import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { HttpAIProviderTransport } from '@neqtra/ai-engine';
import { createApp } from './app.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const CLIENT = `oaiapp_${runId}`;
const FULL_SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

/** Stand-in for OpenAI. */
const openai = {
  nonce: '',
  subject: 'user-1',
  scope: FULL_SCOPE,
  signingKey: privateKey as crypto.KeyObject,
  expiresIn: 3600,
  refreshError: '',
  stream: [] as object[],
  tokenForms: [] as URLSearchParams[],
  requests: [] as Array<{ auth: string; body: Record<string, any> }>,
  revoked: 0,
};

const answer = (text: string) => [
  { type: 'response.output_text.delta', delta: text.slice(0, 3) },
  { type: 'response.output_text.delta', delta: text.slice(3) },
  { type: 'response.completed', response: { usage: { input_tokens: 12, output_tokens: 7 } } },
];

useMockedFetch();

describe('ChatGPT plan', () => {
  let token = '';
  let org = '';
  let userId = '';
  let agentId = '';

  const as = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', org);
  const post = (path: string, body: object = {}) =>
    as(request(app).post(`/api/v1/ai${path}`)).send(body);
  const status = async () => (await as(request(app).get('/api/v1/ai/chatgpt'))).body.data;
  const start = async (body: object = {}) => {
    const res = await post('/chatgpt/connect', body);
    const params = new URL(res.body.data.url).searchParams;
    openai.nonce = params.get('nonce')!;
    return params;
  };
  const callback = async (query: Record<string, string>) => {
    const res = await request(app).get('/api/v1/ai/chatgpt/callback').query(query);
    expect(res.status).toBe(302);
    return new URL(res.headers.location).searchParams.get('chatgpt');
  };
  const connect = async (body: object = {}) =>
    callback({ state: (await start(body)).get('state')!, code: 'c', client_id: CLIENT });
  const provider = () =>
    prisma.aIProvider.findFirstOrThrow({ where: { organizationId: org, type: 'OPENAI' } });

  beforeAll(async () => {
    for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) vi.stubEnv(k, '');
    setAITransportForTests(new HttpAIProviderTransport((url, init) => fetch(url, init)));
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `plan-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: 'Plan Owner',
      organizationName: `Plan ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    agentId = (
      await as(request(app).post('/api/v1/ai/agents'))
        .set('X-Workspace-Id', reg.body.data.user.organizations[0].workspaces[0].id)
        .send({ name: 'Ava', systemInstructions: 'Answer politely and briefly.' })
    ).body.data.id;
  });

  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      const auth = new Headers(init?.headers).get('Authorization') ?? '';
      if (u.endsWith('/oauth/token')) {
        const form = new URLSearchParams(String(init?.body));
        openai.tokenForms.push(form);
        const n = openai.tokenForms.length;
        if (form.get('grant_type') === 'refresh_token' && openai.refreshError) {
          return Response.json({ error: openai.refreshError }, { status: 400 });
        }
        return Response.json({
          access_token: `access-${n}`,
          refresh_token: `refresh-${n}`,
          expires_in: openai.expiresIn,
          scope: openai.scope,
          id_token: jwt.sign({ nonce: openai.nonce, email: 'me@example.com' }, openai.signingKey, {
            algorithm: 'RS256',
            keyid: 'k1',
            issuer: 'https://auth.openai.com',
            audience: CLIENT,
            subject: openai.subject,
            expiresIn: 600,
          }),
        });
      }
      if (u.endsWith('/jwks.json')) {
        return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
      }
      if (u.endsWith('/openid-configuration')) {
        return Response.json({ revocation_endpoint: 'https://auth.openai.com/revoke' });
      }
      if (u.endsWith('/revoke')) {
        openai.revoked += 1;
        return new Response('');
      }
      if (u.endsWith('/v1/models')) {
        return Response.json({
          models: [
            { slug: 'plan-a', display_name: 'Plan A', visibility: 'list' },
            { slug: 'plan-b', display_name: 'Plan B', visibility: 'list' },
            { slug: 'secret', visibility: 'hide' },
          ],
        });
      }
      if (u === 'https://api.openai.com/v1/responses') {
        openai.requests.push({ auth, body: JSON.parse(String(init?.body)) });
        const events = openai.stream.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
        return new Response(events);
      }
      throw new Error(`Unexpected request to ${u}`);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.aIProvider.deleteMany({ where: { organizationId: org } });
    await prisma.aIUsageRecord.deleteMany({ where: { organizationId: org } });
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('asks OpenAI for plan usage the documented way', async () => {
    const p = await start();
    expect(p.get('client_id')).toBe('dynamic_agent_client');
    expect(p.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/ai\/chatgpt\/callback$/);
    expect(p.get('scope')).toBe(FULL_SCOPE);
    expect(p.get('ext_agent_host_id')).toMatch(
      /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect((await start()).get('ext_agent_host_id')).toBe(p.get('ext_agent_host_id'));
  });

  it('turns away unknown, declined, forged and incomplete sign-ins', async () => {
    expect(await callback({ state: 'made-up', code: 'c', client_id: CLIENT })).toBe('expired');
    const state = (await start()).get('state')!;
    expect(await callback({ state, error: 'access_denied' })).toBe('declined');
    expect(await callback({ state, code: 'c', client_id: CLIENT })).toBe('expired');

    openai.signingKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(await connect()).toBe('failed');
    openai.signingKey = privateKey;

    const params = await start();
    openai.nonce = 'replayed';
    const replay = { state: params.get('state')!, code: 'c', client_id: CLIENT };
    expect(await callback(replay)).toBe('failed');

    openai.scope = 'openid email profile';
    expect(await connect()).toBe('declined');
    openai.scope = FULL_SCOPE;
    expect((await status()).connected).toBe(false);
  });

  it('connects, keeps tokens encrypted, and offers only the plan’s models', async () => {
    expect(await connect()).toBe('connected');
    expect(await status()).toMatchObject({ connected: true, email: 'me@example.com' });
    expect(JSON.stringify((await provider()).config)).not.toMatch(/access-|refresh-/);

    const list = await as(request(app).get('/api/v1/ai/providers'));
    expect(JSON.stringify(list.body)).not.toMatch(/clientId|session|oaiapp_/);
    const ready = list.body.data.filter((p: { ready: boolean }) => p.ready);
    expect(ready).toHaveLength(1);
    expect(ready[0].chatgptPlan).toBe(true);
    expect(ready[0].models.map((m: { modelKey: string }) => m.modelKey)).toEqual(['plan-a', 'plan-b']);
  });

  it('writes replies on the plan, without storing them at OpenAI', async () => {
    // Picked while an API key was in use: not part of the plan, so the plan's model is used
    const luna = await prisma.aIModel.findFirstOrThrow({ where: { modelKey: 'gpt-6-luna' } });
    await as(request(app).patch(`/api/v1/ai/agents/${agentId}`)).send({ modelId: luna.id });
    openai.stream = answer('Happy to help!');
    const res = await post(`/agents/${agentId}/test`, { message: 'Hi' });
    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('Happy to help!');
    const { auth, body } = openai.requests.at(-1)!;
    expect(auth).toMatch(/^Bearer access-/);
    expect(body).toMatchObject({ model: 'plan-a', store: false, stream: true });
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'model', 'store', 'stream']);
    expect(body.input.every((m: { role: string }) => m.role !== 'system')).toBe(true);
    const spent = await prisma.aIUsageRecord.aggregate({
      where: { organizationId: org },
      _sum: { estimatedCostUsd: true, outputTokens: true },
    });
    expect(spent._sum).toEqual({ estimatedCostUsd: 0, outputTokens: 14 });
  });

  it('explains a reached limit without trying again, and rejects half an answer', async () => {
    openai.requests = [];
    openai.stream = [
      {
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } },
      },
    ];
    const limited = await post(`/agents/${agentId}/test`, { message: 'Hi' });
    expect(limited.status).toBe(502);
    expect(limited.body.error.message).toMatch(/plan limit is reached/);
    expect(openai.requests).toHaveLength(1);
    openai.stream = answer('Half').slice(0, 2);
    expect((await post(`/agents/${agentId}/test`, { message: 'Hi' })).status).toBe(502);
  });

  it('renews the sign-in once for parallel requests', async () => {
    openai.stream = answer('Hello there');
    openai.expiresIn = 60;
    await connect();
    openai.expiresIn = 3600;
    openai.tokenForms = [];
    const results = await Promise.all(
      [1, 2, 3].map(() => post(`/agents/${agentId}/test`, { message: 'Hi' }))
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(openai.tokenForms).toHaveLength(1);
    expect(openai.tokenForms[0].get('client_id')).toBe(CLIENT);
  });

  it('asks to sign in again when access was revoked, with the same registration', async () => {
    openai.expiresIn = 60;
    await connect();
    openai.expiresIn = 3600;
    openai.refreshError = 'invalid_grant';
    const res = await post(`/agents/${agentId}/test`, { message: 'Hi' });
    openai.refreshError = '';
    expect(res.body.error.message).toMatch(/sign-in has ended/);
    expect(await status()).toMatchObject({ connected: false, error: expect.stringMatching(/ended/) });

    expect((await start()).get('client_id')).toBe(CLIENT);
    openai.subject = 'someone-else';
    expect(await connect()).toBe('wrong_account');
    expect(await connect({ newAccount: true })).toBe('connected');
  });

  it('signs out at OpenAI too, and when an API key replaces the plan', async () => {
    openai.revoked = 0;
    expect((await post('/chatgpt/sign-out')).body.data).toEqual({ revoked: true });
    expect(openai.revoked).toBe(1);
    expect((await status()).connected).toBe(false);
    expect((await post(`/agents/${agentId}/test`, { message: 'Hi' })).status).toBe(422);

    await connect();
    await post('/providers', { name: 'OpenAI', type: 'OPENAI', apiKey: 'sk-test' });
    expect(openai.revoked).toBe(2);
    expect((await status()).connected).toBe(false);
  });

  it('is only for people who manage agents', async () => {
    const role = (r: 'SALES_REP' | 'ORG_OWNER') =>
      prisma.organizationMember.updateMany({ where: { organizationId: org }, data: { role: r } });
    await role('SALES_REP');
    expect((await post('/chatgpt/connect')).status).toBe(403);
    expect((await post('/chatgpt/sign-out')).status).toBe(403);
    await role('ORG_OWNER');
  });
});
