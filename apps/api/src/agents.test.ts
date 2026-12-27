import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { AIIntelligenceEngine, HttpAIProviderTransport } from '@neqtra/ai-engine';
import { createApp } from './app.js';
import { pickAgent } from './modules/ai/reply.service.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const KEY = `key-${runId}`;

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
}

const CLASSIFIED = JSON.stringify({
  intent: 'INTERESTED',
  sentiment: 'POSITIVE',
  priority: 'MEDIUM',
  confidence: 0.95,
  entities: {},
  summary: 'Wants to know more.',
  recommended_action: 'reply',
  requires_human_review: false,
});

/** Answers like the real Gemini and Anthropic APIs, thinking parts included. */
function fakeProviders(answer?: () => Response) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ url: String(url), headers: init?.headers as Record<string, string>, body });
    if (answer) return answer();
    const system = JSON.stringify(body.systemInstruction ?? body.system ?? body.messages?.[0]);
    const text = system.includes('classification engine')
      ? `Here it is:\n${CLASSIFIED}`
      : 'Happy to help!';
    if (String(url).includes('generativelanguage')) {
      return Response.json({
        candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 20 },
      });
    }
    if (String(url).includes('anthropic')) {
      return Response.json({
        content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 25 },
      });
    }
    return Response.json({ choices: [{ message: { content: text } }] });
  });
  return calls;
}

useMockedFetch();

describe('Inbox agents', () => {
  let token = '';
  let org = '';
  let ws = '';
  let userId = '';
  let agentId = '';
  let n = 0;

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);
  const post = (path: string, body: object = {}) =>
    as(request(app).post(`/api/v1${path}`)).send(body);
  const patch = (id: string, body: object) =>
    as(request(app).patch(`/api/v1/ai/agents/${id}`)).send(body);
  const newAgent = async (body: object = {}) =>
    (
      await post('/ai/agents', {
        name: `Agent ${++n}`,
        systemInstructions: 'Answer politely and briefly.',
        ...body,
      })
    ).body.data.id as string;
  const thread = async (directions: Array<'INBOUND' | 'OUTBOUND'> = ['INBOUND']) => {
    const contact = await prisma.contact.create({
      data: { organizationId: org, workspaceId: ws, firstName: 'C', email: `a${++n}-${runId}@x.com` },
    });
    return prisma.conversation.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        contactId: contact.id,
        channel: 'email',
        messages: {
          create: directions.map((direction, i) => ({
            organizationId: org,
            senderType: direction === 'INBOUND' ? ('CONTACT' as const) : ('HUMAN_AGENT' as const),
            direction,
            bodyText: `message ${i}`,
            sentAt: new Date(Date.now() - 60_000 + i),
          })),
        },
      },
    });
  };

  beforeAll(async () => {
    for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) vi.stubEnv(k, '');
    setAITransportForTests(new HttpAIProviderTransport((url, init) => fetch(url, init)));
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `agents-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: 'Agent Owner',
      organizationName: `Agents ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
    // These tests make more agents than the starter plan allows
    const plan = await prisma.plan.upsert({
      where: { code: 'enterprise' },
      create: {
        code: 'enterprise',
        name: 'Enterprise',
        monthlyPriceCents: 0,
        yearlyPriceCents: 0,
        maxUsers: 500,
        maxWorkspaces: 100,
        maxAgents: 250,
        maxActiveWorkflows: 500,
        monthlyExecutions: 100000,
        monthlyAiCredits: 100000,
        features: {},
      },
      update: {},
    });
    await prisma.subscription.updateMany({ where: { organizationId: org }, data: { planId: plan.id } });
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

  it.each([
    ['self-signed certificate', /certificate isn't valid/],
    ['getaddrinfo ENOTFOUND', /Could not open this website/],
  ])('explains why a website could not be read: %s', async (reason, message) => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed', { cause: new Error(reason) })
    );
    const res = await post('/knowledge/extract-url', { url: 'example.com' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(message);
  });

  it('says clearly that a key is missing', async () => {
    agentId = await newAgent();
    const calls = fakeProviders();
    const res = await post(`/ai/agents/${agentId}/test`, { message: 'Hi' });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/No AI key/);
    expect(calls).toHaveLength(0);
    expect((await post(`/ai/agents/${agentId}/activate`)).status).toBe(400);
  });

  it('uses the key the organization added, over the built-in providers', async () => {
    const saved = await post('/ai/providers', {
      name: 'Google Gemini',
      type: 'GEMINI',
      apiKey: KEY,
      defaultModelKey: 'gemini-3.8-flash',
    });
    expect(saved.status).toBe(201);
    const list = (await as(request(app).get('/api/v1/ai/providers'))).body.data;
    for (const p of list) expect(p.ready, p.type).toBe(p.type === 'GEMINI');

    const calls = fakeProviders();
    const res = await post(`/ai/agents/${agentId}/test`, { message: 'Tell me more' });
    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('Happy to help!');
    expect(res.body.data.classification.intent).toBe('INTERESTED');
    expect(res.body.data.usage.outputTokens).toBe(50);
    expect(calls[0].url).toContain('/models/gemini-3.8-flash:generateContent');
    expect(calls[0].url).not.toContain(KEY);
    expect(calls[0].headers['x-goog-api-key']).toBe(KEY);
    expect((await post(`/ai/agents/${agentId}/activate`)).body.data.status).toBe('ACTIVE');
  });

  it('runs a chosen built-in model on the organization’s key', async () => {
    const lite = await prisma.aIModel.findFirstOrThrow({
      where: { modelKey: 'gemini-3.5-flash-lite', provider: { organizationId: null } },
    });
    await patch(agentId, { modelId: lite.id });
    const calls = fakeProviders();
    expect((await post(`/ai/agents/${agentId}/test`, { message: 'Hi' })).status).toBe(200);
    expect(calls[0].url).toContain('gemini-3.5-flash-lite');
    expect(calls[0].headers['x-goog-api-key']).toBe(KEY);
    await patch(agentId, { modelId: null });
  });

  it.each([
    [401, /rejected the API key/, 1],
    [404, /no model called "gemini-3.8-flash"/, 1],
    [429, /out of credit/, 2],
    [400, /rejected the API key/, 1],
  ])('explains a %i from the provider', async (status, message, tries) => {
    const calls = fakeProviders(() => new Response('{"error":{"message":"API key not valid."}}', { status }));
    const res = await post(`/ai/agents/${agentId}/test`, { message: 'Hi' });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toMatch(message);
    expect(calls).toHaveLength(tries);
  });

  it('says when the key works but the model name does not', async () => {
    const engine = new HttpAIProviderTransport(async (url) =>
      url.includes('/models/') && !url.endsWith('/gemini-3.8-flash') ? new Response('{}', { status: 400 }) : Response.json({ models: [] })
    );
    const test = (modelKey: string) => engine.testConnection({ providerType: 'GEMINI', apiKey: 'k', modelKey });
    expect((await test('gemini-3.8-flash')).ok).toBe(true);
    expect(await test('Gemini 3.8 Flash')).toMatchObject({ ok: false, error: expect.stringContaining('no model called "Gemini 3.8 Flash"') });
  });

  it('asks a person when the classification is unreadable', async () => {
    fakeProviders(() =>
      Response.json({ candidates: [{ content: { parts: [{ text: 'no json here' }] } }] })
    );
    const res = await post(`/ai/agents/${agentId}/test`, { message: 'Hi' });
    expect(res.status).toBe(200);
    expect(res.body.data.classification.intent).toBe('UNKNOWN');
    expect(res.body.data.safety.safeToAutoSend).toBe(false);
  });

  it('sends current Claude models only what they accept', async () => {
    const calls = fakeProviders();
    const { reply } = await new AIIntelligenceEngine(new HttpAIProviderTransport((url, init) => fetch(url, init))).generateReply({
      config: { providerType: 'ANTHROPIC', apiKey: 'k', modelKey: 'claude-opus-5-5', temperature: 0.3 },
      systemInstructions: 'x',
      communicationStyle: 'formal',
      contactName: 'C',
      conversationHistory: [{ role: 'assistant', content: 'We wrote first' }],
    });
    expect(reply).toBe('Happy to help!');
    expect(calls[0].body).not.toHaveProperty('temperature');
    const roles = calls[0].body.messages.map((m: { role: string }) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'user']);
  });

  it('keeps only the newest draft per thread', async () => {
    fakeProviders();
    const t = await thread();
    const pending = () =>
      prisma.approvalRequest.count({ where: { conversationId: t.id, status: 'PENDING' } });
    const first = await post('/ai/replies/generate', { conversationId: t.id });
    expect(first.body.data.autonomousOutcome).toBe('QUEUED_FOR_APPROVAL');
    await post('/ai/replies/generate', { conversationId: t.id });
    expect(await pending()).toBe(1);
    const old = first.body.data.approvalRequest.id;
    expect((await post(`/ai/approvals/${old}/approve`)).status).toBe(404);
  });

  it('only suggests when the agent is set to suggest', async () => {
    fakeProviders();
    await patch(agentId, { executionMode: 'SUGGEST_ONLY' });
    const t = await thread();
    const res = await post('/ai/replies/generate', { conversationId: t.id });
    expect(res.body.data).toMatchObject({ autonomousOutcome: 'SUGGESTED', approvalRequest: null });
  });

  it('stops at the agent’s own daily limits', async () => {
    fakeProviders();
    const t = await thread();
    await patch(agentId, { maxDailyActions: 1 });
    const limited = await post('/ai/replies/generate', { conversationId: t.id });
    expect(limited.status).toBe(429);
    expect(limited.body.error.message).toMatch(/limit of 1/);
    await patch(agentId, { maxDailyActions: 100, dailyBudgetUsd: 0.1 });
    await prisma.aIUsageRecord.updateMany({ where: { agentId }, data: { estimatedCostUsd: 1 } });
    expect((await post(`/ai/agents/${agentId}/test`, { message: 'Hi' })).body.error.code).toBe(
      'AGENT_BUDGET_EXCEEDED'
    );
    await patch(agentId, { dailyBudgetUsd: 100 });
  });

  it('picks the active agent for the channel, not an unfinished one', async () => {
    const draft = await newAgent();
    const whatsapp = await newAgent({ connectedChannels: ['whatsapp'] });
    await prisma.aIAgent.update({ where: { id: whatsapp }, data: { status: 'ACTIVE' } });
    expect((await pickAgent(ws, 'email', true))?.id).toBe(agentId);
    expect((await pickAgent(ws, 'email'))?.id).toBe(agentId);
    expect((await pickAgent(ws, 'whatsapp', true))?.id).toBe(whatsapp);
    await post(`/ai/agents/${agentId}/pause`);
    await post(`/ai/agents/${whatsapp}/pause`);
    expect(await pickAgent(ws, 'email', true)).toBeNull();
    expect((await pickAgent(ws, 'email'))?.id).toBe(draft);
    await as(request(app).delete(`/api/v1/ai/agents/${draft}`));
    expect(await pickAgent(ws, 'email')).toBeNull();
  });
});
