import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { decryptSecret, encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';

/**
 * M2 Gmail OAuth hardening (S-1, S-2, S-3, S-4, S-5, S-7, S-8, S-11). Every Google call is a
 * mock; the fetch spy refuses any Google host, so nothing leaves the machine.
 */
const g = vi.hoisted(() => ({
  exchangeCalls: 0,
  exchange: null as null | (() => Promise<unknown>),
  account: { ok: true, externalAccountId: 'acct-1', accountEmail: 'box-1@example.test' } as Record<string, unknown>,
  revokes: [] as string[],
  revokeResult: { ok: true, status: 200 } as { ok: boolean; status?: number; error?: string },
  gmailSends: 0,
  googleFetches: 0,
}));

vi.mock('@neqtra/integrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('@neqtra/integrations')>();
  return {
    ...real,
    exchangeGmailOAuthCode: async () => {
      g.exchangeCalls++;
      await new Promise((r) => setTimeout(r, 30));
      if (g.exchange) return g.exchange();
      return { access_token: `at-${crypto.randomUUID()}`, refresh_token: `rt-${crypto.randomUUID()}`, expires_in: 3600, scope: real.GMAIL_SCOPES.join(' '), token_type: 'Bearer' };
    },
    testGmailConnection: async () => ({ latencyMs: 1, ...g.account }),
    revokeGoogleToken: async (token: string) => {
      g.revokes.push(token);
      return g.revokeResult;
    },
    getProviderAdapter: (provider: string) => {
      const adapter = real.getProviderAdapter(provider as never);
      if (provider.toUpperCase() !== 'GMAIL') return adapter;
      return {
        ...adapter,
        sendMessage: async () => {
          g.gmailSends++;
          return { delivered: false, httpStatus: 500, retryable: false, error: 'must not be reached' };
        },
      };
    },
  };
});

const realFetch = globalThis.fetch;
vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (/google(apis)?\.com/i.test(url)) {
    g.googleFetches++;
    throw new Error('Google is unreachable in this test');
  }
  return realFetch(input, init);
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const savedEnv = { id: process.env.GOOGLE_CLIENT_ID, uri: process.env.GOOGLE_REDIRECT_URI };
type Tenant = { userId: string; orgId: string; wsId: string; h: Record<string, string> };
let A: Tenant;
let B: Tenant;

async function register(label: string): Promise<Tenant> {
  const email = `m2-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: 'StrongPassword123!',
    fullName: `M2 ${label}`,
    organizationName: `M2 ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  return {
    userId: res.body.data.user.id,
    orgId: org.id,
    wsId: org.workspaces[0].id,
    h: { Authorization: `Bearer ${res.body.data.accessToken}`, 'X-Organization-Id': org.id, 'X-Workspace-Id': org.workspaces[0].id },
  };
}

/** Starts a connect; returns the state and the binding cookie the browser would hold. */
async function startConnect(t: Tenant) {
  const r = await request(app).post('/api/v1/integrations/gmail/connect').set(t.h).send({});
  expect(r.status).toBe(201);
  const cookies = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
  const binding = cookies.find((c) => c.startsWith('neqtra_oauth_state='))!;
  return { state: r.body.data.state as string, url: new URL(r.body.data.authorizationUrl), setCookie: binding, cookie: binding.split(';')[0] };
}
const callback = (query: Record<string, string>, cookie?: string) => {
  const r = request(app).get(`/api/v1/integrations/gmail/callback?${new URLSearchParams(query).toString()}`);
  return cookie ? r.set('Cookie', cookie) : r;
};
const resultOf = (location: string) => {
  const u = new URL(location);
  return { origin: u.origin, path: u.pathname, oauth: u.searchParams.get('oauth'), code: u.searchParams.get('code'), provider: u.searchParams.get('provider') };
};
const gmailIntegrations = (t: Tenant) => prisma.integration.findMany({ where: { organizationId: t.orgId, provider: 'GMAIL' }, include: { oauthTokens: true, accounts: true } });
const stateRow = (state: string) => prisma.oAuthState.findUniqueOrThrow({ where: { stateToken: state } });

beforeAll(async () => {
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:4000/api/v1/integrations/gmail/callback';
  A = await register('a');
  B = await register('b');
});
beforeEach(async () => {
  g.exchangeCalls = 0;
  g.exchange = null;
  g.account = { ok: true, externalAccountId: 'acct-1', accountEmail: 'box-1@example.test' };
  g.revokes.length = 0;
  g.revokeResult = { ok: true, status: 200 };
  g.gmailSends = 0;
  g.googleFetches = 0;
  for (const t of [A, B]) await prisma.integration.deleteMany({ where: { organizationId: t.orgId } });
});
afterAll(async () => {
  process.env.GOOGLE_CLIENT_ID = savedEnv.id;
  process.env.GOOGLE_REDIRECT_URI = savedEnv.uri;
  if (savedEnv.id === undefined) delete process.env.GOOGLE_CLIENT_ID;
  if (savedEnv.uri === undefined) delete process.env.GOOGLE_REDIRECT_URI;
  for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  expect(g.googleFetches).toBe(0);
});

describe('S-3 read-only scopes at connect', () => {
  it('the authorization URL asks for exactly openid, userinfo.email and gmail.readonly', async () => {
    const { url } = await startConnect(A);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('scope')!.split(' ')).toEqual([
      'openid',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/gmail.readonly',
    ]);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });
});

describe('S-1 the callback is bound to the browser that started the flow', () => {
  it('connect sets an httpOnly, SameSite=Lax cookie scoped to the integrations path, holding a hash of the state', async () => {
    const { state, setCookie } = await startConnect(A);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\/api\/v1\/integrations/);
    expect(setCookie).not.toContain(state);
    expect(setCookie).toContain(crypto.createHash('sha256').update(state).digest('hex'));
  });

  it.each([
    ['no cookie', undefined],
    ['a wrong cookie', 'neqtra_oauth_state=0000000000000000000000000000000000000000000000000000000000000000'],
    ['a malformed cookie', 'neqtra_oauth_state=short'],
  ])('a valid state with %s is refused, nothing is stored, and the state stays usable', async (_label, cookie) => {
    const { state } = await startConnect(A);
    const r = await callback({ state, code: 'c' }, cookie);
    expect(r.status).toBe(302);
    expect(resultOf(r.headers.location)).toMatchObject({ oauth: 'error', code: 'SESSION_MISMATCH' });
    expect(g.exchangeCalls).toBe(0);
    expect(await gmailIntegrations(A)).toHaveLength(0);
    expect((await stateRow(state)).consumedAt).toBeNull();
  });

  it('the matching cookie connects and is cleared afterwards', async () => {
    const { state, cookie } = await startConnect(A);
    const r = await callback({ state, code: 'c' }, cookie);
    expect(resultOf(r.headers.location)).toMatchObject({ oauth: 'connected', provider: 'gmail' });
    const cleared = ([] as string[]).concat(r.headers['set-cookie'] ?? []).find((c) => c.startsWith('neqtra_oauth_state='));
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    const [integration] = await gmailIntegrations(A);
    expect(integration).toMatchObject({ status: 'CONNECTED', workspaceId: A.wsId });
    expect(integration.oauthTokens).toHaveLength(1);
  });
});

describe('S-2 the state is consumed atomically and only once', () => {
  it('two concurrent callbacks with one state: exactly one passes, the code is exchanged once', async () => {
    const { state, cookie } = await startConnect(A);
    const [r1, r2] = await Promise.all([callback({ state, code: 'c' }, cookie), callback({ state, code: 'c' }, cookie)]);
    const codes = [resultOf(r1.headers.location), resultOf(r2.headers.location)].map((x) => x.code ?? x.oauth).sort();
    expect(codes).toEqual(['INVALID_STATE', 'connected']);
    expect(g.exchangeCalls).toBe(1);
    expect(await gmailIntegrations(A)).toHaveLength(1);
  });
  it('a reused state is refused', async () => {
    const { state, cookie } = await startConnect(A);
    await callback({ state, code: 'c' }, cookie);
    expect(resultOf((await callback({ state, code: 'c' }, cookie)).headers.location).code).toBe('INVALID_STATE');
  });
  it('an expired state is refused', async () => {
    const { state, cookie } = await startConnect(A);
    await prisma.oAuthState.update({ where: { stateToken: state }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(resultOf((await callback({ state, code: 'c' }, cookie)).headers.location).code).toBe('INVALID_STATE');
    expect(g.exchangeCalls).toBe(0);
  });
  it('a state for another provider is refused', async () => {
    const { state, cookie } = await startConnect(A);
    const r = await request(app).get(`/api/v1/integrations/outlook/callback?state=${state}&code=c`).set('Cookie', cookie);
    expect(resultOf(r.headers.location).code).toBe('INVALID_STATE');
  });
});

describe('S-4 / S-11 every outcome redirects into the app with a fixed code', () => {
  it('APP_URL is the web app on 5173 and success lands on the mailboxes page', async () => {
    expect(env.APP_URL).toBe('http://localhost:5173');
    const { state, cookie } = await startConnect(A);
    const r = await callback({ state, code: 'c' }, cookie);
    expect(r.status).toBe(302);
    expect(resultOf(r.headers.location)).toEqual({ origin: env.APP_URL, path: '/app/mailboxes', oauth: 'connected', code: null, provider: 'gmail' });
  });
  it('the user declining at Google gives OAUTH_DENIED and consumes the state', async () => {
    const { state, cookie } = await startConnect(A);
    const r = await callback({ state, error: 'access_denied' }, cookie);
    expect(resultOf(r.headers.location)).toMatchObject({ oauth: 'error', code: 'OAUTH_DENIED' });
    expect((await stateRow(state)).consumedAt).not.toBeNull();
    expect(g.exchangeCalls).toBe(0);
  });
  it('missing parameters give INVALID_CALLBACK, an unknown provider UNSUPPORTED_PROVIDER', async () => {
    expect(resultOf((await callback({})).headers.location).code).toBe('INVALID_CALLBACK');
    expect(resultOf((await request(app).get('/api/v1/integrations/smartlead/callback?state=x&code=y')).headers.location).code).toBe('UNSUPPORTED_PROVIDER');
  });
  it('a failed exchange gives TOKEN_EXCHANGE_FAILED, and Google text appears in neither the redirect nor the body', async () => {
    g.exchange = async () => {
      throw new Error('Gmail OAuth token exchange failed (400 invalid_grant)');
    };
    const { state, cookie } = await startConnect(A);
    const r = await callback({ state, code: 'c' }, cookie);
    expect(resultOf(r.headers.location)).toMatchObject({ oauth: 'error', code: 'TOKEN_EXCHANGE_FAILED' });
    expect(r.headers.location).not.toContain('invalid_grant');
    expect(r.text).not.toContain('invalid_grant');
    expect(await gmailIntegrations(A)).toHaveLength(0);
  });
});

describe('S-8 no tokens are kept for an account that fails the identity check', () => {
  it('nothing is stored and the tokens are revoked', async () => {
    g.account = { ok: false, error: 'Gmail API HTTP 403' };
    g.exchange = async () => ({ access_token: 'at-x', refresh_token: 'rt-x', expires_in: 3600, scope: 'openid', token_type: 'Bearer' });
    const { state, cookie } = await startConnect(A);
    const r = await callback({ state, code: 'c' }, cookie);
    expect(resultOf(r.headers.location)).toMatchObject({ oauth: 'error', code: 'IDENTITY_CHECK_FAILED' });
    expect(await gmailIntegrations(A)).toHaveLength(0);
    expect(await prisma.oAuthToken.count({ where: { organizationId: A.orgId } })).toBe(0);
    expect(g.revokes).toEqual(['rt-x']);
  });
});

describe('S-7 reconnecting the same mailbox replaces its tokens instead of duplicating it', () => {
  it('same account twice: one integration, only the new token; a missing new refresh token keeps the old one', async () => {
    const first = await startConnect(A);
    await callback({ state: first.state, code: 'c' }, first.cookie);
    const [before] = await gmailIntegrations(A);
    const oldRefresh = decryptSecret(before.oauthTokens[0].encryptedRefreshToken!, env.ENCRYPTION_KEY);
    await prisma.integration.update({ where: { id: before.id }, data: { status: 'REQUIRES_REAUTH', lastError: 'old' } });

    g.exchange = async () => ({ access_token: 'at-new', expires_in: 3600, scope: 'openid', token_type: 'Bearer' });
    const second = await startConnect(A);
    expect(resultOf((await callback({ state: second.state, code: 'c' }, second.cookie)).headers.location).oauth).toBe('connected');

    const after = await gmailIntegrations(A);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before.id, status: 'CONNECTED', lastError: null });
    expect(after[0].oauthTokens).toHaveLength(1);
    expect(after[0].oauthTokens[0].id).not.toBe(before.oauthTokens[0].id);
    expect(decryptSecret(after[0].oauthTokens[0].encryptedAccessToken, env.ENCRYPTION_KEY)).toBe('at-new');
    expect(decryptSecret(after[0].oauthTokens[0].encryptedRefreshToken!, env.ENCRYPTION_KEY)).toBe(oldRefresh);
    expect(after[0].accounts).toHaveLength(1);
  });
  it('a different account creates a second integration; another tenant is never matched', async () => {
    const one = await startConnect(A);
    await callback({ state: one.state, code: 'c' }, one.cookie);
    g.account = { ok: true, externalAccountId: 'acct-2', accountEmail: 'box-2@example.test' };
    const two = await startConnect(A);
    await callback({ state: two.state, code: 'c' }, two.cookie);
    expect(await gmailIntegrations(A)).toHaveLength(2);

    g.account = { ok: true, externalAccountId: 'acct-1', accountEmail: 'box-1@example.test' };
    const other = await startConnect(B);
    await callback({ state: other.state, code: 'c' }, other.cookie);
    expect(await gmailIntegrations(B)).toHaveLength(1);
    expect(await gmailIntegrations(A)).toHaveLength(2);
  });
});

describe('S-5 disconnect revokes at Google and leaves an audit entry', () => {
  async function connected(t: Tenant) {
    const s = await startConnect(t);
    await callback({ state: s.state, code: 'c' }, s.cookie);
    const [i] = await gmailIntegrations(t);
    return { id: i.id, refresh: decryptSecret(i.oauthTokens[0].encryptedRefreshToken!, env.ENCRYPTION_KEY) };
  }
  it('revokes the refresh token, deletes locally, and audits the result', async () => {
    const { id, refresh } = await connected(A);
    const r = await request(app).delete(`/api/v1/integrations/${id}`).set(A.h);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ disconnected: true, revokedAtProvider: true });
    expect(g.revokes).toEqual([refresh]);
    expect(await prisma.integration.count({ where: { id } })).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: id, action: 'INTEGRATION_DISCONNECTED' } });
    expect(audit).toMatchObject({ organizationId: A.orgId, userId: A.userId });
    expect(audit.details).toMatchObject({ provider: 'GMAIL', revokeAttempted: true, revoked: true });
    expect(JSON.stringify(audit.details)).not.toContain(refresh);
  });
  it('a revoke failure still disconnects locally and returns a warning', async () => {
    const { id } = await connected(A);
    g.revokeResult = { ok: false, status: 503, error: 'network_error' };
    const r = await request(app).delete(`/api/v1/integrations/${id}`).set(A.h);
    expect(r.status).toBe(200);
    expect(r.body.data.revokedAtProvider).toBe(false);
    expect(r.body.data.warning).toMatch(/Google Account/);
    expect(await prisma.integration.count({ where: { id } })).toBe(0);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { resourceId: id } })).details).toMatchObject({ revoked: false, revokeError: 'network_error' });
  });
  it('another tenant gets 404 and nothing is revoked', async () => {
    const { id } = await connected(A);
    expect((await request(app).delete(`/api/v1/integrations/${id}`).set(B.h)).status).toBe(404);
    expect(g.revokes).toEqual([]);
    expect(await prisma.integration.count({ where: { id } })).toBe(1);
  });
});

describe('S-3 a read-only Gmail connection cannot send', () => {
  it('a reply through a read-only Gmail grant is a typed 403, with no refresh and no Google call', async () => {
    allowOutbound(A.orgId); // past the A-16 guard, so this tests the scope check itself
    await prisma.integration.create({
      data: {
        organizationId: A.orgId,
        workspaceId: A.wsId,
        provider: 'GMAIL',
        displayName: 'Read-only',
        status: 'CONNECTED',
        lastTestedAt: new Date(),
        oauthTokens: {
          create: {
            organizationId: A.orgId,
            encryptedAccessToken: encryptSecret('at', env.ENCRYPTION_KEY!),
            encryptedRefreshToken: encryptSecret('rt', env.ENCRYPTION_KEY!),
            scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly',
            expiresAt: new Date(Date.now() - 1000),
          },
        },
      },
    });
    const contact = await prisma.contact.create({ data: { organizationId: A.orgId, workspaceId: A.wsId, firstName: 'Lee', email: `m2-buyer-${runId}@example.test` } });
    const conv = await prisma.conversation.create({
      data: { organizationId: A.orgId, workspaceId: A.wsId, contactId: contact.id, channel: 'email', subject: 'Hi', status: 'OPEN', lastMessageAt: new Date() },
    });
    const r = await request(app).post(`/api/v1/conversations/${conv.id}/messages`).set(A.h).send({ bodyText: 'Hello' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('SEND_SCOPE_NOT_GRANTED');
    expect(g.gmailSends).toBe(0);
    expect(g.googleFetches).toBe(0);
  });
});
