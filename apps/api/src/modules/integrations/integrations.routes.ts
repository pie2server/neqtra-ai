import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma, type IntegrationProvider, type Prisma } from '@neqtra/database';
import { AppError, NotFoundError, decryptSecret, encryptSecret } from '@neqtra/shared';
import {
  PROVIDER_CATALOG,
  buildGmailAuthUrl,
  buildOutlookAuthUrl,
  exchangeGmailOAuthCode,
  exchangeOutlookOAuthCode,
  generatePkcePair,
  getProviderAdapter,
  getProviderMeta,
  revokeGoogleToken,
  testExternalConnector,
  testGmailConnection,
  testOutlookConnection,
  verifyProviderInboundWebhookSignature,
} from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { logger } from '../../lib/logger.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { realtimeBus } from '../../lib/realtime.js';
import { assertSafeExternalUrl } from '../../lib/ssrf.js';
import { runIntegrationSync, SyncInProgressError } from './sync.service.js';
import { statusAfterCustomerReply } from '../ai/reply-policy.js';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const integrationsRouter = Router();

function normalizeProviderKey(raw: string): IntegrationProvider {
  const up = raw.trim().toUpperCase();
  const aliases: Record<string, IntegrationProvider> = {
    WHATSAPP: 'WHATSAPP_BUSINESS',
    OUTLOOK_CALENDAR: 'MICROSOFT_CALENDAR',
    EMAILBISON: 'EMAIL_BISON',
    CALCOM: 'CAL_COM',
  };
  return aliases[up] ?? (up as IntegrationProvider);
}

function stripIntegrationSecrets<T extends { encryptedWebhookSecret?: string | null }>(item: T) {
  const { encryptedWebhookSecret: _hidden, ...rest } = item;
  return rest;
}

function generateEncryptedWebhookSecret() {
  const plaintext = `whsec_in_${crypto.randomBytes(24).toString('hex')}`;
  return {
    plaintext,
    encrypted: encryptSecret(plaintext, env.ENCRYPTION_KEY),
  };
}

/**
 * Validates tenant-supplied destination URLs in integration credentials before they are stored.
 * Requests re-validate at connect time anyway (resilientFetch -> secureFetch).
 */
async function assertCredentialUrlsSafe(provider: string, credentials: Record<string, string>): Promise<void> {
  for (const urlKey of ['baseUrl', 'webhookUrl', 'endpointUrl'] as const) {
    const val = credentials[urlKey];
    if (val && /^https?:\/\//i.test(val)) {
      await assertSafeExternalUrl(val);
    } else if (val && provider !== 'GOHIGHLEVEL' && (urlKey === 'webhookUrl' || val.includes('://'))) {
      await assertSafeExternalUrl(val);
    }
  }
}

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

// ============================================================================
// PUBLIC OAUTH CALLBACK & PROVIDER WEBHOOK ENDPOINTS (STATE / SIGNATURE VERIFIED)
// ============================================================================

/** Browser-binding cookie for the OAuth round trip (S-1): holds sha256(state), never the state itself. */
const OAUTH_COOKIE = 'neqtra_oauth_state';
const OAUTH_COOKIE_PATH = '/api/v1/integrations';
const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const OAUTH_PROVIDERS = new Set<IntegrationProvider>(['GMAIL', 'GOOGLE_CALENDAR', 'OUTLOOK', 'MICROSOFT_CALENDAR']);

/** Fixed result codes shown to the user; provider error text never leaves the server. */
type OAuthResultCode =
  | 'OAUTH_DENIED'
  | 'INVALID_CALLBACK'
  | 'INVALID_STATE'
  | 'SESSION_MISMATCH'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'IDENTITY_CHECK_FAILED'
  | 'UNSUPPORTED_PROVIDER'
  | 'INTERNAL_ERROR';

function oauthRedirect(res: Response, provider: string, result: { code: OAuthResultCode } | { connected: true }) {
  res.clearCookie(OAUTH_COOKIE, { path: OAUTH_COOKIE_PATH });
  const params = new URLSearchParams({ provider: provider.toLowerCase() });
  if ('code' in result) params.set('oauth', 'error'), params.set('code', result.code);
  else params.set('oauth', 'connected');
  res.redirect(302, `${env.APP_URL}/app/mailboxes?${params.toString()}`);
}

/** Best-effort revoke of tokens we will not keep (S-8). */
async function revokeUnkept(provider: IntegrationProvider, token: string | undefined) {
  if (!token || (provider !== 'GMAIL' && provider !== 'GOOGLE_CALENDAR')) return;
  const r = await revokeGoogleToken(token);
  if (!r.ok) logger.warn({ provider, status: r.status, error: r.error }, 'oauth.revoke_unkept_failed');
}

/**
 * GET /api/v1/integrations/:provider/callback
 * Public (Google redirects here). Requires the browser-binding cookie set at connect (S-1),
 * consumes the state atomically (S-2), and always ends with a redirect into the app (S-4).
 * Tokens are kept only for a verified account (S-8); a reconnect of the same account replaces
 * the existing connection's tokens instead of creating a duplicate (S-7).
 */
integrationsRouter.get('/:provider/callback', async (req, res) => {
  const provider = String(req.params.provider).toUpperCase() as IntegrationProvider;
  const fail = (code: OAuthResultCode, extra: Record<string, unknown> = {}) => {
    logger.warn({ provider, code, ...extra }, 'oauth.callback_failed');
    oauthRedirect(res, provider, { code });
  };
  try {
    if (!OAUTH_PROVIDERS.has(provider)) return fail('UNSUPPORTED_PROVIDER');
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const providerError = typeof req.query.error === 'string' ? req.query.error : '';
    if (!state || (!code && !providerError)) return fail('INVALID_CALLBACK');

    const cookie = typeof req.cookies?.[OAUTH_COOKIE] === 'string' ? (req.cookies[OAUTH_COOKIE] as string) : '';
    const expected = sha256(state);
    if (cookie.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(cookie), Buffer.from(expected))) {
      return fail('SESSION_MISMATCH');
    }

    const now = new Date();
    const consumed = await prisma.oAuthState.updateMany({
      where: { stateToken: state, provider, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) return fail('INVALID_STATE');
    const oauthState = await prisma.oAuthState.findUniqueOrThrow({ where: { stateToken: state } });

    if (providerError) return fail('OAUTH_DENIED', { providerError: providerError.slice(0, 40) });

    let accessToken = '';
    let refreshToken: string | undefined;
    let expiresIn = 3600;
    let scope = '';
    try {
      const isGoogle = provider === 'GMAIL' || provider === 'GOOGLE_CALENDAR';
      const tokens = await (isGoogle ? exchangeGmailOAuthCode : exchangeOutlookOAuthCode)({
        clientId: (isGoogle ? process.env.GOOGLE_CLIENT_ID : process.env.MICROSOFT_CLIENT_ID) || '',
        clientSecret: (isGoogle ? process.env.GOOGLE_CLIENT_SECRET : process.env.MICROSOFT_CLIENT_SECRET) || '',
        redirectUri: oauthState.redirectUri,
        code,
        codeVerifier: oauthState.codeVerifier,
      });
      accessToken = tokens.access_token;
      refreshToken = tokens.refresh_token;
      expiresIn = tokens.expires_in;
      scope = tokens.scope ?? '';
    } catch (err) {
      // The package's message carries only the HTTP status and the provider's short error code.
      return fail('TOKEN_EXCHANGE_FAILED', { reason: (err as Error).message.slice(0, 120) });
    }

    const testResult =
      provider === 'GMAIL'
        ? await testGmailConnection(accessToken)
        : provider === 'OUTLOOK'
          ? await testOutlookConnection(accessToken)
          : await testExternalConnector({ provider, credentials: { accessToken } });
    if (!testResult.ok || !testResult.externalAccountId) {
      await revokeUnkept(provider, refreshToken ?? accessToken);
      return fail('IDENTITY_CHECK_FAILED');
    }

    const tokenData = {
      organizationId: oauthState.organizationId,
      encryptedAccessToken: encryptSecret(accessToken, env.ENCRYPTION_KEY),
      encryptedRefreshToken: refreshToken ? encryptSecret(refreshToken, env.ENCRYPTION_KEY) : null,
      scope,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
    const accountData = { accountEmail: testResult.accountEmail ?? null, accountName: testResult.accountName ?? null };
    const logData = {
      organizationId: oauthState.organizationId,
      workspaceId: oauthState.workspaceId,
      level: 'info',
    };

    const existing = await prisma.integration.findFirst({
      where: {
        organizationId: oauthState.organizationId,
        workspaceId: oauthState.workspaceId,
        provider,
        accounts: { some: { externalAccountId: testResult.externalAccountId } },
      },
      include: { oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });

    if (existing) {
      // Reconnect: one connection per mailbox. Keep the old refresh token if Google sent none.
      await prisma.$transaction([
        prisma.oAuthToken.deleteMany({ where: { integrationId: existing.id } }),
        prisma.integration.update({
          where: { id: existing.id },
          data: {
            displayName: testResult.accountEmail ?? existing.displayName,
            status: 'CONNECTED',
            lastError: null,
            lastTestedAt: new Date(),
            oauthTokens: {
              create: {
                ...tokenData,
                encryptedRefreshToken: tokenData.encryptedRefreshToken ?? existing.oauthTokens[0]?.encryptedRefreshToken ?? null,
              },
            },
            logs: { create: { ...logData, action: 'OAUTH_RECONNECT', message: `Reconnected ${provider}` } },
          },
        }),
        prisma.integrationAccount.updateMany({
          where: { integrationId: existing.id, externalAccountId: testResult.externalAccountId },
          data: accountData,
        }),
      ]);
    } else {
      const generatedWebhook = generateEncryptedWebhookSecret();
      await prisma.integration.create({
        data: {
          organizationId: oauthState.organizationId,
          workspaceId: oauthState.workspaceId,
          provider,
          displayName: testResult.accountEmail ?? `${provider} Account`,
          status: 'CONNECTED',
          encryptedWebhookSecret: generatedWebhook.encrypted,
          webhookSecretRotatedAt: new Date(),
          lastTestedAt: new Date(),
          oauthTokens: { create: tokenData },
          accounts: {
            create: {
              organizationId: oauthState.organizationId,
              workspaceId: oauthState.workspaceId,
              externalAccountId: testResult.externalAccountId,
              ...accountData,
            },
          },
          logs: { create: { ...logData, action: 'OAUTH_CALLBACK', message: `Connected ${provider}` } },
        },
      });
    }
    oauthRedirect(res, provider, { connected: true });
  } catch (err) {
    fail('INTERNAL_ERROR', { error: (err as Error)?.name });
  }
});

/**
 * GET /api/v1/integrations/inbound/whatsapp_business — Meta Cloud API Webhook Challenge
 */
integrationsRouter.get('/inbound/whatsapp_business', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'neqtra-whatsapp-verify';

  if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Invalid verify token' } });
});

/**
 * Per-integration cryptographically verified inbound webhook processor.
 * Supports multiple vendor HMAC schemes over raw wire HTTP bytes, timestamp replay windows,
 * per-integration idempotency keys, and strict workspace isolation (never uses JWT_SECRET).
 */
async function handleInboundIntegrationWebhook(
  req: Request & { rawBody?: Buffer },
  res: Response,
  next: NextFunction
) {
  try {
    const providerParam = normalizeProviderKey(String(req.params.provider));
    const integrationId =
      (typeof req.params.integrationId === 'string' && req.params.integrationId.trim()) ||
      (typeof req.headers['x-integration-id'] === 'string' && req.headers['x-integration-id'].trim()) ||
      (typeof req.query.integrationId === 'string' && req.query.integrationId.trim()) ||
      '';

    if (!integrationId) {
      throw new AppError(
        400,
        'INTEGRATION_ID_REQUIRED',
        'Per-integration webhook authentication requires integrationId in URL path (/inbound/:provider/:integrationId), X-Integration-Id header, or integrationId query parameter.'
      );
    }

    const integration = await prisma.integration.findUnique({
      where: { id: integrationId },
      select: {
        id: true,
        organizationId: true,
        workspaceId: true,
        provider: true,
        encryptedWebhookSecret: true,
      },
    });

    if (!integration || integration.provider !== providerParam) {
      throw new NotFoundError('Integration');
    }

    if (!integration.encryptedWebhookSecret) {
      throw new AppError(
        401,
        'WEBHOOK_SECRET_NOT_CONFIGURED',
        'No inbound webhook secret is configured for this integration. Rotate the webhook secret first.'
      );
    }

    // Strict workspace boundary: reject spoofed workspace headers/params targeting another workspace
    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const claimedWorkspaceId =
      (typeof req.headers['x-workspace-id'] === 'string' && req.headers['x-workspace-id'].trim()) ||
      (typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()) ||
      (typeof bodyObj.workspaceId === 'string' && bodyObj.workspaceId.trim()) ||
      undefined;

    if (claimedWorkspaceId && claimedWorkspaceId !== integration.workspaceId) {
      throw new AppError(
        403,
        'WEBHOOK_WORKSPACE_MISMATCH',
        'Webhook payload/header workspaceId does not match the authenticated integration workspace.'
      );
    }

    const rawBuffer = req.rawBody;
    if (!rawBuffer || rawBuffer.length === 0) {
      throw new AppError(400, 'MISSING_RAW_BODY', 'Raw HTTP body bytes are required for webhook verification');
    }

    const perIntegrationSecret = decryptSecret(
      integration.encryptedWebhookSecret,
      env.ENCRYPTION_KEY
    );

    const sigCheck = verifyProviderInboundWebhookSignature({
      provider: integration.provider,
      rawBody: rawBuffer,
      headers: req.headers as Record<string, string | string[] | undefined>,
      secret: perIntegrationSecret,
    });

    if (!sigCheck.valid) {
      throw new AppError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        sigCheck.reason ?? 'Invalid per-integration webhook signature'
      );
    }

    const rawIdemKey =
      (typeof req.headers['x-idempotency-key'] === 'string' &&
        req.headers['x-idempotency-key'].trim()) ||
      (typeof req.headers['x-slack-request-id'] === 'string' &&
        req.headers['x-slack-request-id'].trim()) ||
      crypto.createHash('sha256').update(rawBuffer).digest('hex');

    const scopedIdempotencyKey = `${integration.id}:${rawIdemKey}`;

    const existing = await prisma.webhookEvent.findUnique({
      where: { idempotencyKey: scopedIdempotencyKey },
    });
    if (existing) {
      res.status(200).json({ success: true, data: { duplicate: true, eventId: existing.id } });
      return;
    }

    const adapter = getProviderAdapter(integration.provider);
    const normalized = adapter?.parseWebhook?.(bodyObj, req.headers) ?? null;

    let event;
    try {
      event = await prisma.webhookEvent.create({
        data: {
          organizationId: integration.organizationId,
          integrationId: integration.id,
          provider: integration.provider,
          eventType: String(normalized?.eventType ?? bodyObj.eventType ?? 'provider.event'),
          idempotencyKey: scopedIdempotencyKey,
          payload: bodyObj as Prisma.InputJsonValue,
          verified: true,
          processedAt: new Date(),
        },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        const concurrent = await prisma.webhookEvent.findUnique({
          where: { idempotencyKey: scopedIdempotencyKey },
        });
        if (concurrent) {
          res.status(200).json({ success: true, data: { duplicate: true, eventId: concurrent.id } });
          return;
        }
      }
      throw err;
    }

    const workspaceId = integration.workspaceId;
    const organizationId = integration.organizationId;

    let ingestedConversationId: string | undefined;
    if (
      normalized?.eventType === 'message.received' &&
      normalized.contactEmail &&
      normalized.bodyText
    ) {
      const contact = await prisma.contact.upsert({
        where: {
          workspaceId_email: { workspaceId, email: normalized.contactEmail },
        },
        update: {
          firstName: normalized.contactFirstName || undefined,
          lastName: normalized.contactLastName || undefined,
          company: normalized.company || undefined,
        },
        create: {
          organizationId,
          workspaceId,
          email: normalized.contactEmail,
          firstName: normalized.contactFirstName || normalized.contactEmail.split('@')[0],
          lastName: normalized.contactLastName ?? null,
          company: normalized.company ?? null,
          source: integration.provider.toLowerCase(),
        },
      });

      let conv = normalized.externalThreadId
        ? await prisma.conversation.findFirst({
            where: { workspaceId, externalThreadId: normalized.externalThreadId },
          })
        : null;
      if (!conv) {
        conv = await prisma.conversation.create({
          data: {
            organizationId,
            workspaceId,
            contactId: contact.id,
            channel: normalized.channel ?? 'email',
            externalThreadId: normalized.externalThreadId ?? null,
            subject: normalized.subject ?? `Reply from ${contact.firstName}`,
            status: 'OPEN',
            unreadCount: 1,
            lastMessageAt: new Date(),
          },
        });
      } else {
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { unreadCount: { increment: 1 }, lastMessageAt: new Date(), status: statusAfterCustomerReply(conv.status) },
        });
      }

      await prisma.message.create({
        data: {
          organizationId,
          conversationId: conv.id,
          senderType: 'CONTACT',
          direction: 'INBOUND',
          bodyText: normalized.bodyText,
          externalMessageId: normalized.externalMessageId ?? null,
          providerName: integration.provider,
          receivedAt: new Date(normalized.occurredAt ?? Date.now()),
        },
      });
      ingestedConversationId = conv.id;
      realtimeBus.emit(
        organizationId,
        'message.created',
        { conversationId: conv.id, channel: conv.channel, provider: integration.provider },
        workspaceId
      );
    } else if (
      normalized?.externalMessageId &&
      normalized.deliveryStatus &&
      (normalized.eventType === 'message.delivered' ||
        normalized.eventType === 'message.bounced' ||
        normalized.eventType === 'message.failed')
    ) {
      const msg = await prisma.message.findFirst({
        where: {
          organizationId,
          externalMessageId: normalized.externalMessageId,
          conversation: { workspaceId },
        },
        include: { conversation: { select: { id: true, contactId: true } } },
      });
      if (msg) {
        await prisma.message.update({
          where: { id: msg.id },
          data: {
            deliveryStatus: normalized.deliveryStatus,
            metadata: {
              ...((msg.metadata as Record<string, unknown>) ?? {}),
              lastWebhookStatus: normalized.deliveryStatus,
              failureReason: normalized.failureReason ?? null,
              webhookUpdatedAt: new Date().toISOString(),
            },
          },
        });
        await recordActivityEvent({
          organizationId,
          workspaceId,
          contactId: msg.conversation.contactId,
          conversationId: msg.conversationId,
          eventType:
            normalized.deliveryStatus === 'DELIVERED' ? 'MESSAGE_DELIVERED' : 'MESSAGE_FAILED',
          title: `Delivery status updated to ${normalized.deliveryStatus} via ${integration.provider}`,
          description: normalized.failureReason ?? normalized.externalMessageId,
        });
        realtimeBus.emit(
          organizationId,
          'message.status_updated',
          {
            conversationId: msg.conversationId,
            messageId: msg.id,
            deliveryStatus: normalized.deliveryStatus,
            provider: integration.provider,
          },
          workspaceId
        );
      }
    }

    res.status(201).json({
      success: true,
      data: {
        duplicate: false,
        eventId: event.id,
        signatureScheme: sigCheck.scheme,
        normalizedEventType: normalized?.eventType ?? null,
        ingestedConversationId,
      },
    });
  } catch (err) {
    next(err);
  }
}

integrationsRouter.post('/inbound/:provider/:integrationId', handleInboundIntegrationWebhook);
integrationsRouter.post('/inbound/:provider', handleInboundIntegrationWebhook);

// ============================================================================
// AUTHENTICATED TENANT-ISOLATED INTEGRATION HUB ENDPOINTS
// ============================================================================

integrationsRouter.use(requireAuth, requireTenantContext);

integrationsRouter.get('/catalog', requirePermission('integrations:read'), (_req, res) => {
  res.json({ success: true, data: PROVIDER_CATALOG });
});

integrationsRouter.get(
  '/',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const items = await prisma.integration.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          accounts: true,
          permissions: true,
          syncStates: true,
          syncJobs: { orderBy: { createdAt: 'desc' }, take: 5 },
          logs: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: items.map(stripIntegrationSecrets) });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const item = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          accounts: true,
          permissions: true,
          syncStates: true,
          syncJobs: { orderBy: { createdAt: 'desc' }, take: 20 },
          logs: { orderBy: { createdAt: 'desc' }, take: 30 },
          fieldMappings: true,
          conflicts: { where: { resolvedAt: null } },
        },
      });
      if (!item) throw new NotFoundError('Integration');
      res.json({ success: true, data: stripIntegrationSecrets(item) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:provider/connect
 * Starts OAuth 2.0 + PKCE flow (for Gmail/Outlook) OR stores AES-256-GCM encrypted API credentials.
 * Never marks CONNECTED until a real provider connection test succeeds.
 */
integrationsRouter.post(
  '/:provider/connect',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const providerKey = normalizeProviderKey(String(req.params.provider));
      const meta = getProviderMeta(providerKey);
      if (!meta) throw new NotFoundError(`Integration provider ${providerKey}`);

      const workspaceId = await resolveWorkspaceId(req);

      if (meta.authMethod === 'oauth2' && (providerKey === 'GMAIL' || providerKey === 'OUTLOOK' || providerKey === 'GOOGLE_CALENDAR' || providerKey === 'MICROSOFT_CALENDAR')) {
        const isGoogle = providerKey === 'GMAIL' || providerKey === 'GOOGLE_CALENDAR';
        const clientId = isGoogle ? process.env.GOOGLE_CLIENT_ID : process.env.MICROSOFT_CLIENT_ID;
        const redirectUri =
          (providerKey === 'GMAIL'
            ? process.env.GOOGLE_REDIRECT_URI
            : providerKey === 'GOOGLE_CALENDAR'
              ? process.env.GOOGLE_CALENDAR_REDIRECT_URI
              : providerKey === 'OUTLOOK'
                ? process.env.MICROSOFT_REDIRECT_URI
                : process.env.MICROSOFT_CALENDAR_REDIRECT_URI) ||
          `${env.API_URL}/api/v1/integrations/${providerKey.toLowerCase()}/callback`;

        if (!clientId) {
          throw new AppError(
            422,
            'OAUTH_CREDENTIALS_MISSING',
            `Missing ${isGoogle ? 'GOOGLE_CLIENT_ID' : 'MICROSOFT_CLIENT_ID'} in server environment. Configure OAuth credentials before connecting ${meta.name}.`,
            { requiredEnvVars: meta.requiredEnvVars, setupInstructions: meta.setupInstructions }
          );
        }

        const stateToken = crypto.randomBytes(24).toString('hex');
        const { codeVerifier, codeChallenge } = generatePkcePair();
        // S-1: the callback only completes in the browser that started this flow.
        res.cookie(OAUTH_COOKIE, sha256(stateToken), {
          httpOnly: true,
          sameSite: 'lax',
          secure: env.NODE_ENV === 'production',
          path: OAUTH_COOKIE_PATH,
          maxAge: 10 * 60 * 1000,
        });

        await prisma.oAuthState.create({
          data: {
            organizationId: req.tenant!.organizationId,
            workspaceId,
            userId: req.auth!.userId,
            provider: providerKey,
            stateToken,
            codeVerifier,
            redirectUri,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          },
        });

        const authorizationUrl = isGoogle
          ? buildGmailAuthUrl({
              clientId,
              redirectUri,
              state: stateToken,
              codeChallenge,
              scopes: meta.oauthScopes,
            })
          : buildOutlookAuthUrl({
              clientId,
              redirectUri,
              state: stateToken,
              codeChallenge,
              scopes: meta.oauthScopes,
            });

        res.status(201).json({
          success: true,
          data: {
            mode: 'oauth2',
            authorizationUrl,
            state: stateToken,
            scopes: meta.oauthScopes,
          },
        });
        return;
      }

      // API Key / Bot Token / SMTP credentials flow (encrypted at rest, status = AWAITING_CREDENTIALS)
      const body = z
        .object({
          displayName: z.string().trim().min(2).max(100).default(meta.name),
          credentials: z.record(z.string()).default({}),
          settings: z.record(z.unknown()).optional(),
        })
        .parse(req.body ?? {});

      await assertCredentialUrlsSafe(providerKey, body.credentials);

      const generatedWebhook = generateEncryptedWebhookSecret();

      const integration = await prisma.integration.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          provider: providerKey,
          displayName: body.displayName,
          status: 'AWAITING_CREDENTIALS',
          encryptedWebhookSecret: generatedWebhook.encrypted,
          webhookSecretRotatedAt: new Date(),
          settings: body.settings as Prisma.InputJsonValue | undefined,
          credentials: {
            create: {
              organizationId: req.tenant!.organizationId,
              encryptedPayload: encryptSecret(JSON.stringify(body.credentials), env.ENCRYPTION_KEY),
            },
          },
          logs: {
            create: {
              organizationId: req.tenant!.organizationId,
              workspaceId,
              level: 'info',
              action: 'CREDENTIALS_SAVED',
              message: `Encrypted credentials and unique webhook secret initialized for ${meta.name}. Run connection test to verify.`,
            },
          },
        },
      });

      res.status(201).json({
        success: true,
        data: {
          ...stripIntegrationSecrets(integration),
          webhookSecret: generatedWebhook.plaintext,
          inboundWebhookUrl: `${env.API_URL}/api/v1/integrations/inbound/${providerKey.toLowerCase()}/${integration.id}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:id/test
 * Executes a real provider connection check and updates Integration.status honestly.
 */
integrationsRouter.post(
  '/:id/test',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      let result;
      if (integration.oauthTokens[0]) {
        const token = await resolveFreshOAuthAccessToken(
          integration.provider,
          integration.oauthTokens[0]
        );
        result =
          integration.provider === 'GMAIL'
            ? await testGmailConnection(token)
            : integration.provider === 'OUTLOOK'
              ? await testOutlookConnection(token)
              : await testExternalConnector({
                  provider: integration.provider,
                  credentials: { accessToken: token },
                });
      } else if (integration.credentials[0]) {
        const creds = JSON.parse(
          decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
        ) as Record<string, string>;
        result = await testExternalConnector({
          provider: integration.provider,
          credentials: creds,
        });
      } else {
        result = { ok: false, latencyMs: 0, error: 'No credentials stored for this integration' };
      }

      await prisma.integration.update({
        where: { id: integration.id },
        data: {
          status: result.ok ? 'CONNECTED' : 'ERROR',
          lastTestedAt: new Date(),
          lastError: result.ok ? null : (result.error ?? 'Connection test failed'),
        },
      });

      await prisma.integrationLog.create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          level: result.ok ? 'info' : 'error',
          action: 'CONNECTION_TEST',
          message: result.ok
            ? `Connection verified (${result.latencyMs}ms)`
            : (result.error ?? 'Connection failed'),
        },
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/integrations/:id/sync
 * Runs a tracked IntegrationSyncJob (Gmail/Outlook message sync with duplicate prevention).
 */
integrationsRouter.post(
  '/:id/sync',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');
      if (integration.status !== 'CONNECTED') {
        throw new AppError(
          422,
          'INTEGRATION_NOT_CONNECTED',
          'Integration must pass connection test before synchronizing.'
        );
      }

      let result;
      try {
        result = await runIntegrationSync(integration);
      } catch (err) {
        if (err instanceof SyncInProgressError) {
          throw new AppError(409, 'SYNC_IN_PROGRESS', 'This mailbox is already syncing.');
        }
        throw err;
      }
      if (result.ok) {
        res.json({ success: true, data: result.job });
      } else {
        res.status(502).json({
          success: false,
          error: { code: 'SYNC_FAILED', message: result.job.errorMessage ?? 'Sync failed' },
        });
      }
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id/mappings',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const mappings = await prisma.fieldMapping.findMany({
        where: {
          integrationId: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      res.json({ success: true, data: mappings });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.patch(
  '/:id/mappings',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const input = z
        .object({
          mappings: z.array(
            z.object({
              entityType: z.string().default('contact'),
              internalField: z.string().min(1),
              externalField: z.string().min(1),
              syncDirection: z.enum(['outbound', 'inbound', 'bidirectional']).default('bidirectional'),
              conflictPolicy: z
                .enum(['NEQTRA_WINS', 'EXTERNAL_WINS', 'LATEST_WINS', 'MANUAL'])
                .default('LATEST_WINS'),
            })
          ),
        })
        .parse(req.body);

      const saved = [];
      for (const m of input.mappings) {
        const row = await prisma.fieldMapping.upsert({
          where: {
            integrationId_entityType_internalField: {
              integrationId: integration.id,
              entityType: m.entityType,
              internalField: m.internalField,
            },
          },
          update: {
            externalField: m.externalField,
            syncDirection: m.syncDirection,
            conflictPolicy: m.conflictPolicy,
          },
          create: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            ...m,
          },
        });
        saved.push(row);
      }

      res.json({ success: true, data: saved });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.get(
  '/:id/resources',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
          oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const creds: Record<string, string> = integration.credentials[0]
        ? (JSON.parse(
            decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
          ) as Record<string, string>)
        : {};
      if (integration.oauthTokens[0]) {
        creds.accessToken = await resolveFreshOAuthAccessToken(
          integration.provider,
          integration.oauthTokens[0]
        );
      }

      const adapter = getProviderAdapter(integration.provider);
      const campaigns = adapter?.listCampaigns ? await adapter.listCampaigns(creds).catch(() => []) : [];
      const mailboxes = adapter?.listMailboxes ? await adapter.listMailboxes(creds).catch(() => []) : [];
      res.json({ success: true, data: { campaigns, mailboxes } });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  '/:id/rotate-credentials',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const { credentials } = z
        .object({ credentials: z.record(z.string()).refine((o) => Object.keys(o).length > 0) })
        .parse(req.body ?? {});
      // Same destination rules as connect; previously rotation stored URLs unchecked (N4).
      await assertCredentialUrlsSafe(integration.provider, credentials);

      await prisma.$transaction([
        prisma.integrationCredential.create({
          data: {
            organizationId: integration.organizationId,
            integrationId: integration.id,
            encryptedPayload: encryptSecret(JSON.stringify(credentials), env.ENCRYPTION_KEY),
          },
        }),
        prisma.integration.update({
          where: { id: integration.id },
          data: { status: 'AWAITING_CREDENTIALS', lastError: null },
        }),
        prisma.integrationLog.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'CREDENTIALS_ROTATED',
            message: 'Encrypted credentials rotated. Run connection test to re-verify.',
          },
        }),
      ]);

      res.json({ success: true, data: { rotated: true, status: 'AWAITING_CREDENTIALS' } });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  '/:id/rotate-webhook-secret',
  rejectDuringImpersonation,
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      const generated = generateEncryptedWebhookSecret();
      const [updated] = await prisma.$transaction([
        prisma.integration.update({
          where: { id: integration.id },
          data: {
            encryptedWebhookSecret: generated.encrypted,
            webhookSecretVersion: { increment: 1 },
            webhookSecretRotatedAt: new Date(),
          },
          select: {
            id: true,
            provider: true,
            webhookSecretVersion: true,
            webhookSecretRotatedAt: true,
          },
        }),
        prisma.integrationLog.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'WEBHOOK_SECRET_ROTATED',
            message: 'Per-integration inbound webhook signing secret rotated.',
          },
        }),
      ]);

      res.json({
        success: true,
        data: {
          rotated: true,
          version: updated.webhookSecretVersion,
          rotatedAt: updated.webhookSecretRotatedAt,
          webhookSecret: generated.plaintext,
          inboundWebhookUrl: `${env.API_URL}/api/v1/integrations/inbound/${integration.provider.toLowerCase()}/${integration.id}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.delete(
  '/:id',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!integration) throw new NotFoundError('Integration');

      // S-5: revoke the grant at Google before forgetting the token. A revoke failure never blocks
      // the local disconnect; the user is told to remove access in their Google account.
      let revoke: { attempted: boolean; ok: boolean; status?: number; error?: string } = { attempted: false, ok: false };
      if (integration.provider === 'GMAIL' || integration.provider === 'GOOGLE_CALENDAR') {
        const token = await prisma.oAuthToken.findFirst({ where: { integrationId: integration.id }, orderBy: { createdAt: 'desc' } });
        if (token) {
          let plaintext: string | null = null;
          try {
            plaintext = decryptSecret(token.encryptedRefreshToken ?? token.encryptedAccessToken, env.ENCRYPTION_KEY);
          } catch {
            revoke = { attempted: false, ok: false, error: 'token_unreadable' };
          }
          if (plaintext) revoke = { attempted: true, ...(await revokeGoogleToken(plaintext)) };
        }
      }

      await prisma.$transaction([
        prisma.integration.delete({ where: { id: integration.id } }),
        prisma.auditLog.create({
          data: {
            organizationId: integration.organizationId,
            userId: req.auth!.userId,
            action: 'INTEGRATION_DISCONNECTED',
            resource: 'Integration',
            resourceId: integration.id,
            details: {
              workspaceId: integration.workspaceId,
              provider: integration.provider,
              revokeAttempted: revoke.attempted,
              revoked: revoke.ok,
              revokeStatus: revoke.status ?? null,
              revokeError: revoke.error ?? null,
            },
          },
        }),
      ]);
      const needsManualRevoke = revoke.attempted && !revoke.ok;
      res.json({
        success: true,
        data: {
          disconnected: true,
          revokedAtProvider: revoke.ok,
          ...(needsManualRevoke || revoke.error === 'token_unreadable'
            ? { warning: 'Disconnected here, but Google did not confirm the access was removed. Remove Neqtra in your Google Account under Security > Third-party connections.' }
            : {}),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
