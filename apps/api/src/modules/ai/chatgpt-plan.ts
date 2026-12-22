import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma, type AIProvider, type Prisma } from '@neqtra/database';
import { AppError, decryptSecret, encryptSecret } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

/**
 * "Sign in with ChatGPT": AI requests run on the user's own ChatGPT plan instead of an API key.
 * OpenAI offers this without approval only to apps that run on the user's own computer.
 * Docs: https://developers.openai.com/siwc/token-sharing-open-source
 */
const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const NEW_CLIENT = 'dynamic_agent_client';
const REDIRECT_URI = `http://127.0.0.1:${env.PORT}/api/v1/ai/chatgpt/callback`;
const ATTEMPT_TTL_MS = 15 * 60_000;
const SIGN_IN_AGAIN = 'Your ChatGPT sign-in has ended. Connect it again under Providers & Models.';

/** Stored in AIProvider.config. The registration outlives sign-out, as OpenAI asks. */
interface PlanConnection {
  clientId: string;
  subject: string;
  email: string | null;
  modelKeys: string[];
  /** Encrypted; null when signed out. */
  session: string | null;
}

interface PlanSession {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  scope?: string;
}

type ProviderConfig = Pick<AIProvider, 'config'>;

interface Attempt {
  organizationId: string;
  clientId: string | null;
  verifier: string;
  nonce: string;
  expiresAt: number;
}

const attempts = new Map<string, Attempt>();
const refreshing = new Map<string, Promise<string>>();

const connectionOf = (p: ProviderConfig | null): PlanConnection | null =>
  (p?.config as { chatgpt?: PlanConnection } | null)?.chatgpt ?? null;

const toConfig = (chatgpt: PlanConnection) => ({ chatgpt }) as unknown as Prisma.InputJsonValue;

const seal = (session: PlanSession) => encryptSecret(JSON.stringify(session), env.ENCRYPTION_KEY);
const unseal = (session: string) =>
  JSON.parse(decryptSecret(session, env.ENCRYPTION_KEY)) as PlanSession;

const findProvider = (organizationId: string) =>
  prisma.aIProvider.findFirst({ where: { organizationId, type: 'OPENAI' } });

export const isPlanAvailable = () =>
  ['localhost', '127.0.0.1'].includes(new URL(env.API_URL).hostname);

export const usesChatgptPlan = (p: ProviderConfig) => Boolean(connectionOf(p)?.session);

/** The plan has its own model list; a model outside it is replaced by the plan's first one. */
export function planModel(p: ProviderConfig, wanted?: string | null): string | null {
  const { modelKeys } = connectionOf(p)!;
  return wanted && modelKeys.includes(wanted) ? wanted : (modelKeys[0] ?? null);
}

export async function getPlanStatus(organizationId: string) {
  const provider = await findProvider(organizationId);
  const connection = connectionOf(provider);
  return {
    available: isPlanAvailable(),
    connected: Boolean(connection?.session),
    email: connection?.email ?? null,
    error: connection && !connection.session ? (provider?.lastError ?? null) : null,
  };
}

/** Stable, opaque ID of this installation, shaped as a UUIDv4. */
function hostId(): string {
  const h = crypto.createHmac('sha256', env.ENCRYPTION_KEY).update('siwc-host-id').digest('hex');
  const variant = ((parseInt(h[16], 16) & 3) | 8).toString(16);
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The OpenAI page to send the browser to. */
export async function startPlanSignIn(organizationId: string, newAccount: boolean) {
  if (!isPlanAvailable()) {
    throw new AppError(
      422,
      'CHATGPT_PLAN_UNAVAILABLE',
      'OpenAI only allows this while the app runs on your own computer.'
    );
  }
  for (const [key, attempt] of attempts) {
    if (attempt.expiresAt < Date.now()) attempts.delete(key);
  }
  const known = newAccount ? null : connectionOf(await findProvider(organizationId));
  const random = () => crypto.randomBytes(32).toString('base64url');
  const state = random();
  const attempt: Attempt = {
    organizationId,
    clientId: known?.clientId ?? null,
    verifier: random(),
    nonce: random(),
    expiresAt: Date.now() + ATTEMPT_TTL_MS,
  };
  attempts.set(state, attempt);

  const url = new URL(`${ISSUER}/api/accounts/authorize`);
  url.search = new URLSearchParams({
    client_id: known?.clientId ?? NEW_CLIENT,
    ...(known ? {} : { agent_name_hint: 'Neqtra AI' }),
    ...(known?.email ? { login_hint: known.email } : {}),
    ext_agent_host_id: hostId(),
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    resource: RESOURCE,
    state,
    nonce: attempt.nonce,
    code_challenge_method: 'S256',
    code_challenge: crypto.createHash('sha256').update(attempt.verifier).digest('base64url'),
  }).toString();
  return url.toString();
}

class TokenError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(`OpenAI sign-in error ${status} ${code}`);
  }
}

async function requestTokens(form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${ISSUER}/api/accounts/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...form, resource: RESOURCE }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.ok) return (await res.json()) as TokenResponse;
  const body = (await res.json().catch(() => ({}))) as {
    error?: string | { code?: string };
    code?: string;
  };
  const code = typeof body.error === 'string' ? body.error : (body.error?.code ?? body.code);
  throw new TokenError(res.status, code ?? 'unknown');
}

async function verifyIdToken(idToken: string, clientId: string, nonce: string) {
  const kid = jwt.decode(idToken, { complete: true })?.header.kid;
  const res = await fetch(`${ISSUER}/.well-known/jwks.json`, {
    signal: AbortSignal.timeout(20_000),
  });
  const { keys } = (await res.json()) as { keys: Array<crypto.JsonWebKey & { kid?: string }> };
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error('The ID token was signed with an unknown key');
  return jwt.verify(idToken, crypto.createPublicKey({ key: jwk, format: 'jwk' }), {
    algorithms: ['RS256'],
    issuer: ISSUER,
    audience: clientId,
    nonce,
  }) as jwt.JwtPayload;
}

async function fetchPlanModels(accessToken: string) {
  const res = await fetch(`${RESOURCE}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Could not list the plan's models (${res.status})`);
  const { models = [] } = (await res.json()) as {
    models?: Array<{ slug: string; display_name?: string; visibility?: string }>;
  };
  return models.filter((m) => m.visibility === 'list');
}

export type PlanSignInResult = 'connected' | 'declined' | 'expired' | 'wrong_account' | 'failed';

/** Handles OpenAI's redirect back to this computer. */
export async function finishPlanSignIn(query: {
  state?: string;
  code?: string;
  client_id?: string;
  error?: string;
}): Promise<PlanSignInResult> {
  const attempt = attempts.get(query.state ?? '');
  attempts.delete(query.state ?? '');
  if (!attempt || attempt.expiresAt < Date.now()) return 'expired';
  if (query.error) return query.error === 'access_denied' ? 'declined' : 'failed';

  const clientId = attempt.clientId ?? query.client_id;
  if (!query.code || !clientId || clientId === NEW_CLIENT) return 'failed';
  if (query.client_id && query.client_id !== clientId) return 'failed';

  try {
    const tokens = await requestTokens({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: query.code,
      code_verifier: attempt.verifier,
      redirect_uri: REDIRECT_URI,
    });
    if (!tokens.id_token || !tokens.refresh_token) return 'failed';
    const identity = await verifyIdToken(tokens.id_token, clientId, attempt.nonce);
    if (!identity.sub) return 'failed';
    if (!tokens.scope?.split(' ').includes(PLAN_SCOPE)) return 'declined';

    const { organizationId } = attempt;
    const previous = connectionOf(await findProvider(organizationId));
    if (attempt.clientId && previous?.subject !== identity.sub) return 'wrong_account';

    const models = await fetchPlanModels(tokens.access_token);
    if (!models.length) return 'failed';
    const config = toConfig({
      clientId,
      subject: identity.sub,
      email: typeof identity.email === 'string' ? identity.email : null,
      modelKeys: models.map((m) => m.slug),
      session: seal({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        expiresAt: Date.now() + tokens.expires_in * 1000,
      }),
    });
    const data = {
      config,
      defaultModelKey: models[0].slug,
      fallbackModelKey: null,
      status: 'CONNECTED' as const,
      isEnabled: true,
      isDefault: true,
      lastError: null,
      lastTestedAt: new Date(),
    };
    await prisma.$transaction(async (tx) => {
      // Signing in is a clear choice, so it also wins over keys for other providers
      await tx.aIProvider.updateMany({ where: { organizationId }, data: { isDefault: false } });
      const { id: providerId } = await tx.aIProvider.upsert({
        where: { organizationId_type: { organizationId, type: 'OPENAI' } },
        update: data,
        create: { ...data, organizationId, type: 'OPENAI', name: 'OpenAI' },
      });
      await tx.aIModel.deleteMany({
        where: { providerId, modelKey: { notIn: models.map((m) => m.slug) } },
      });
      for (const m of models) {
        const displayName = m.display_name ?? m.slug;
        await tx.aIModel.upsert({
          where: { providerId_modelKey: { providerId, modelKey: m.slug } },
          update: { displayName, isEnabled: true },
          create: { providerId, modelKey: m.slug, displayName },
        });
      }
    });
    return 'connected';
  } catch (err) {
    // Only the message: the error could otherwise carry request details
    logger.error({ reason: (err as Error).message }, 'ChatGPT sign-in failed');
    return 'failed';
  }
}

/** A valid access token, renewed shortly before it expires. */
export async function getPlanToken(provider: AIProvider): Promise<string> {
  const connection = connectionOf(provider)!;
  const session = unseal(connection.session!);
  if (session.expiresAt > Date.now() + 120_000) return session.accessToken;

  // Each refresh token works once, so parallel callers share one renewal
  const active = refreshing.get(provider.id);
  if (active) return active;
  const run = renew(provider.id).finally(() => refreshing.delete(provider.id));
  refreshing.set(provider.id, run);
  return run;
}

async function renew(providerId: string): Promise<string> {
  // Read again: an earlier renewal may have finished since the caller loaded the provider
  const provider = await prisma.aIProvider.findUnique({ where: { id: providerId } });
  const connection = connectionOf(provider);
  const ended = new AppError(422, 'CHATGPT_SIGN_IN_ENDED', SIGN_IN_AGAIN);
  if (!connection?.session) throw ended;
  const session = unseal(connection.session);
  if (session.expiresAt > Date.now() + 120_000) return session.accessToken;

  let tokens: TokenResponse;
  try {
    tokens = await requestTokens({
      grant_type: 'refresh_token',
      client_id: connection.clientId,
      refresh_token: session.refreshToken,
    });
  } catch (err) {
    const revoked =
      err instanceof TokenError && /invalid_grant|refresh_token|token_expired/.test(err.code);
    if (!revoked) {
      throw new AppError(502, 'AI_UNREACHABLE', 'Could not renew your ChatGPT sign-in. Try again.');
    }
    await prisma.aIProvider.update({
      where: { id: providerId },
      data: {
        config: toConfig({ ...connection, session: null }),
        status: 'ERROR',
        lastError: SIGN_IN_AGAIN,
      },
    });
    throw ended;
  }
  await prisma.aIProvider.update({
    where: { id: providerId },
    data: {
      config: toConfig({
        ...connection,
        session: seal({
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? session.refreshToken,
          idToken: tokens.id_token ?? session.idToken,
          expiresAt: Date.now() + tokens.expires_in * 1000,
        }),
      }),
    },
  });
  return tokens.access_token;
}

/** Ends the session here and at OpenAI. `revoked` is false when OpenAI could not be reached. */
export async function signOutOfPlan(organizationId: string): Promise<{ revoked: boolean }> {
  const provider = await findProvider(organizationId);
  const connection = connectionOf(provider);
  if (!provider || !connection?.session) return { revoked: true };

  const revoked = await revoke(connection.clientId, unseal(connection.session).refreshToken);
  await prisma.$transaction([
    prisma.aIProvider.update({
      where: { id: provider.id },
      data: {
        config: toConfig({ ...connection, session: null }),
        defaultModelKey: null,
        isDefault: false,
        status: 'AWAITING_CREDENTIALS',
        lastError: null,
      },
    }),
    // Agents that used a plan model go back to the default one
    prisma.aIModel.deleteMany({ where: { providerId: provider.id } }),
  ]);
  return { revoked };
}

async function revoke(clientId: string, refreshToken: string): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(10_000);
    const discovery = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal });
    const { revocation_endpoint: endpoint } = (await discovery.json()) as {
      revocation_endpoint?: string;
    };
    if (!endpoint || new URL(endpoint).origin !== ISSUER) return false;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: 'refresh_token',
        client_id: clientId,
      }).toString(),
      signal,
    });
    return res.ok;
  } catch {
    return false;
  }
}
