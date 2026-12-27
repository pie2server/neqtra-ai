import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { OAUTH_PROVIDERS } from '@neqtra/integrations';
import { decryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { getAccessToken } from './lib/integration-auth.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

/** What each provider's "who am I" request answers. */
const ACCOUNTS: Record<string, unknown> = {
  GMAIL: { emailAddress: 'me@x.com' },
  GOOGLE_CALENDAR: { id: 'me@x.com' },
  OUTLOOK: { id: 'ms1', mail: 'me@x.com' },
  MICROSOFT_CALENDAR: { id: 'ms1', mail: 'me@x.com' },
  SLACK: { ok: true, team: 'Acme', team_id: 'T1' },
  HUBSPOT: { portalId: 42 },
  SALESFORCE: { user_id: 'sf1', email: 'me@x.com' },
  PIPEDRIVE: { data: { id: 7, company_id: 9, email: 'me@x.com' } },
  CALENDLY: { resource: { uri: 'https://api.calendly.com/users/1', email: 'me@x.com' } },
  CAL_COM: { data: { id: 5, email: 'me@x.com' } },
  LINKEDIN_PARTNER: { sub: 'li1', email: 'me@x.com' },
  WHATSAPP_BUSINESS: { display_phone_number: '+1 555', verified_name: 'Acme' },
};

useMockedFetch();

describe('One-click integrations', () => {
  const users: Array<{ token: string; org: string; id: string }> = [];
  const as = (req: request.Test, u = users[0]) =>
    req.set('Authorization', `Bearer ${u.token}`).set('X-Organization-Id', u.org);
  const connect = (provider: string, body: object = {}) =>
    as(request(app).post(`/api/v1/integrations/${provider}/connect`)).send(body);
  const complete = (state: string, u = users[0]) =>
    as(request(app).post('/api/v1/integrations/oauth/complete'), u).send({ state, code: 'the-code' });
  const begin = async (provider: string) => {
    const res = await connect(provider);
    expect(res.status, provider).toBe(201);
    return new URL(res.body.data.authorizationUrl);
  };

  let tokenRequests: Array<{ url: string; body: URLSearchParams; auth: string | null }> = [];
  const mockProvider = (provider: string, token: object = {}) => {
    tokenRequests = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === OAUTH_PROVIDERS[provider].tokenUrl) {
        tokenRequests.push({
          url,
          body: init?.body as URLSearchParams,
          auth: new Headers(init?.headers).get('Authorization'),
        });
        return Response.json({
          access_token: `access-${provider}`,
          refresh_token: 'refresh-1',
          expires_in: 3600,
          ...(provider === 'SALESFORCE' ? { instance_url: 'https://acme.my.salesforce.com' } : {}),
          ...(provider === 'PIPEDRIVE' ? { api_domain: 'https://acme.pipedrive.com' } : {}),
          ...token,
        });
      }
      if (url.includes('debug_token')) {
        return Response.json({
          data: { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['waba'] }] },
        });
      }
      if (url.includes('/waba/phone_numbers')) return Response.json({ data: [{ id: 'phone1' }] });
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer access-${provider}`);
      if (provider === 'SALESFORCE') expect(url).toMatch(/^https:\/\/acme\.my\.salesforce\.com\//);
      if (provider === 'PIPEDRIVE') expect(url).toMatch(/^https:\/\/acme\.pipedrive\.com\//);
      return Response.json(ACCOUNTS[provider]);
    });
  };

  beforeAll(async () => {
    for (const config of Object.values(OAUTH_PROVIDERS)) {
      vi.stubEnv(config.clientIdEnv, 'client-id');
      vi.stubEnv(config.clientSecretEnv, 'client-secret');
    }
    vi.stubEnv('GOOGLE_REDIRECT_URI', '');
    vi.stubEnv('MICROSOFT_REDIRECT_URI', '');
    for (const n of [1, 2]) {
      const reg = await request(app).post('/api/v1/auth/register').send({
        email: `connect${n}-${runId}@neqtra-test.com`,
        password: 'StrongPassword123!',
        fullName: 'Connect Owner',
        organizationName: `Connect ${n} ${runId}`,
      });
      const { user, accessToken } = reg.body.data;
      users.push({ token: accessToken, org: user.organizations[0].id, id: user.id });
    }
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.oAuthState.deleteMany({ where: { organizationId: { in: users.map((u) => u.org) } } });
    await prisma.organization.deleteMany({ where: { id: { in: users.map((u) => u.org) } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.$disconnect();
  });

  it.each(Object.keys(OAUTH_PROVIDERS))('%s connects with one click', async (provider) => {
    const url = await begin(provider);
    const config = OAUTH_PROVIDERS[provider];
    expect(url.origin + url.pathname).toBe(config.authorizeUrl);
    expect(url.searchParams.get('redirect_uri')).toBe(
      `${env.API_URL}/api/v1/integrations/oauth/callback`
    );
    expect(url.searchParams.has('code_challenge')).toBe(Boolean(config.pkce));

    mockProvider(provider);
    const res = await complete(url.searchParams.get('state')!);
    expect(res.body.error).toBeUndefined();
    expect(res.status).toBe(201);
    expect(tokenRequests[0].body.get('code')).toBe('the-code');
    expect(tokenRequests[0].body.has('code_verifier')).toBe(Boolean(config.pkce));
    expect(tokenRequests[0].body.has('client_secret')).toBe(!config.basicAuth);
    expect(Boolean(tokenRequests[0].auth)).toBe(Boolean(config.basicAuth));

    const row = await prisma.integration.findUniqueOrThrow({
      where: { id: res.body.data.id },
      include: { oauthTokens: true, accounts: true },
    });
    expect(row.status).toBe('CONNECTED');
    expect(row.accounts).toHaveLength(1);
    expect(row.oauthTokens[0].encryptedAccessToken).not.toContain('access-');
    expect(decryptSecret(row.oauthTokens[0].encryptedAccessToken, env.ENCRYPTION_KEY)).toBe(
      `access-${provider}`
    );

    const test = await as(request(app).post(`/api/v1/integrations/${row.id}/test`));
    expect(test.body.data.ok).toBe(true);
  });

  it('cannot be completed twice, or by someone else', async () => {
    mockProvider('HUBSPOT');
    const state = (await begin('HUBSPOT')).searchParams.get('state')!;
    expect((await complete(state, users[1])).status).toBe(400);
    expect((await complete(state)).status).toBe(201);
    expect((await complete(state)).status).toBe(400);
    // Same account again: refreshed, not duplicated
    expect(await prisma.integration.count({ where: { organizationId: users[0].org, provider: 'HUBSPOT' } })).toBe(1);
  });

  it('hands the browser back to the app, never to another site', async () => {
    const res = await request(app).get(
      '/api/v1/integrations/oauth/callback?state=s&code=c&next=https://evil.com'
    );
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${env.APP_URL}/app/integrations/callback?state=s&code=c`);
  });

  it('saves nothing when sign-in fails or permissions are missing', async () => {
    const count = () => prisma.integration.count({ where: { organizationId: users[0].org } });
    const before = await count();
    mockProvider('SLACK', { access_token: undefined, ok: false, error: 'invalid_code' });
    const slack = await complete((await begin('SLACK')).searchParams.get('state')!);
    expect(slack.status).toBe(502);
    expect(slack.body.error.message).toContain('invalid_code');

    mockProvider('GMAIL', { scope: 'https://www.googleapis.com/auth/userinfo.email' });
    const gmail = await complete((await begin('GMAIL')).searchParams.get('state')!);
    expect(gmail.body.error.code).toBe('OAUTH_PERMISSIONS_MISSING');
    expect(await count()).toBe(before);
  });

  it('renews an expired sign-in once, even for parallel requests', async () => {
    const row = await prisma.integration.findFirstOrThrow({
      where: { organizationId: users[0].org, provider: 'CALENDLY' },
    });
    await prisma.oAuthToken.updateMany({ where: { integrationId: row.id }, data: { expiresAt: new Date(0) } });
    mockProvider('CALENDLY', { access_token: 'renewed' });
    expect(await Promise.all([getAccessToken(row.id), getAccessToken(row.id)])).toEqual(['renewed', 'renewed']);
    expect(tokenRequests).toHaveLength(1);
  });

  it('checks a pasted key before saving it', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 401 }));
    const bad = await connect('INSTANTLY', { credentials: { apiKey: 'wrong' } });
    expect(bad.status).toBe(422);
    expect(await prisma.integration.count({ where: { organizationId: users[0].org, provider: 'INSTANTLY' } })).toBe(0);
    fetchMock.mockImplementation(async () => Response.json({}));
    const good = await connect('INSTANTLY', { credentials: { apiKey: 'right' } });
    expect(good.body.data.status).toBe('CONNECTED');
    const n8n = await connect('N8N', { credentials: { apiKey: 'right', baseUrl: 'https://93.184.216.34' } });
    expect(n8n.body.data.status).toBe('CONNECTED');
    expect((await as(request(app).post(`/api/v1/integrations/${n8n.body.data.id}/sync`))).body.error.code).toBe('SYNC_NOT_SUPPORTED');
    expect((await connect('INSTANTLY')).body.error.code).toBe('CREDENTIALS_REQUIRED');
  });

  it('says what is missing when one-click is not set up', async () => {
    vi.stubEnv('SLACK_CLIENT_SECRET', '');
    const res = await connect('SLACK');
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe("Slack can't be connected yet. Please contact support.");
    expect(res.body.error.details.requiredEnvVars).toContain('SLACK_CLIENT_SECRET');
    const catalog = await as(request(app).get('/api/v1/integrations/catalog'));
    const find = (p: string) => catalog.body.data.find((c: { provider: string }) => c.provider === p);
    expect(find('SLACK').oauth.ready).toBe(false);
    expect(find('HUBSPOT').oauth.ready).toBe(true);
    expect(find('HUBSPOT').oauth.clientId).toBeTruthy();
    expect(find('SLACK').oauth.clientId).toBeNull();
    expect(JSON.stringify(catalog.body)).not.toContain('client-secret');
  });
});
