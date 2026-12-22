import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import { deliverReplyGuarded, statusAfterCustomerReply } from './modules/ai/reply-policy.js';
import { getChannelAdapter } from './lib/adapters.js';

/**
 * AI reply business rules: draft-only manual drafts, human takeover, closed conversations,
 * one agent-selection policy, atomic approvals, retryable delivery, credit accounting.
 * The AI engine and the outbound provider are in-process fakes; nothing leaves the machine.
 */
const state = vi.hoisted(() => ({
  sends: [] as Array<{ to: string; body: string; key?: string }>,
  sendFails: false,
  sendUnknown: false,
  aiFails: false,
  aiCalls: 0,
  safeToAutoSend: true,
  duringGeneration: null as null | (() => Promise<unknown>),
  duringSend: null as null | (() => void),
  sendFinishedAt: 0,
}));

vi.mock('@neqtra/integrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('@neqtra/integrations')>();
  return {
    ...real,
    getProviderAdapter: (provider: string) => {
      const adapter = real.getProviderAdapter(provider as never);
      if (provider.toUpperCase() !== 'SMARTLEAD') return adapter;
      return {
        ...adapter,
        validateCredentials: () => ({ valid: true }),
        sendMessage: async (_creds: unknown, msg: { to: string; bodyText: string; idempotencyKey?: string }) => {
          state.duringSend?.();
          await new Promise((r) => setTimeout(r, 150));
          state.sendFinishedAt = Date.now();
          if (state.sendUnknown) return { delivered: false, httpStatus: 504, retryable: false, outcomeUnknown: true, error: 'gateway timeout' };
          if (state.sendFails) return { delivered: false, httpStatus: 503, retryable: true, error: 'provider unavailable' };
          state.sends.push({ to: msg.to, body: msg.bodyText, key: msg.idempotencyKey });
          return { delivered: true, deliveryStatus: 'SENT', externalMessageId: `ext-${crypto.randomUUID()}`, httpStatus: 200 };
        },
      };
    },
  };
});

vi.mock('./modules/ai/ai.runtime.js', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const completion = { providerType: 'OLLAMA', modelKey: 'fake-model', inputTokens: 10, outputTokens: 10, estimatedCostUsd: 0, latencyMs: 5 };
  return {
    ...real,
    resolveProviderRuntimeConfig: async () => ({ providerType: 'OLLAMA', modelKey: 'fake-model', apiKey: '', temperature: 0.2, maxOutputTokens: 200 }),
    getAIEngine: () => {
      const engine = (real.getAIEngine as () => Record<string, unknown>)();
      return Object.assign(Object.create(engine), {
        classifyMessage: async () => {
          state.aiCalls++;
          if (state.aiFails) throw new Error('provider outage');
          return {
            classification: { intent: 'INTERESTED', confidence: 0.92, sentiment: 'POSITIVE', priority: 'MEDIUM', reasoning: 'fake' },
            safety: { safeToAutoSend: state.safeToAutoSend, optOutDetected: false, promptInjectionDetected: false, flags: [] },
            completion,
          };
        },
        generateReply: async () => {
          await state.duringGeneration?.();
          return { reply: 'Thanks for reaching out. Happy to share more.', citations: [], completion, grounding: { ok: true } };
        },
      });
    },
  };
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
type Tenant = { userId: string; orgId: string; wsId: string; h: Record<string, string> };
let A: Tenant;
let B: Tenant;
let seq = 0;

async function register(label: string): Promise<Tenant> {
  const email = `aireply-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: 'StrongPassword123!',
    fullName: `AI Reply ${label}`,
    organizationName: `AI Reply ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  allowOutbound(org.id);
  const entPlan = await prisma.plan.upsert({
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
  await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: 'ACTIVE', creditsRemaining: 500, planId: entPlan.id } });
  await prisma.integration.create({
    data: {
      organizationId: org.id,
      workspaceId: org.workspaces[0].id,
      provider: 'SMARTLEAD',
      displayName: 'Fake sender',
      status: 'CONNECTED',
      encryptedWebhookSecret: encryptSecret('aireply-webhook-secret', env.ENCRYPTION_KEY!),
      lastTestedAt: new Date(),
    },
  });
  return {
    userId: res.body.data.user.id,
    orgId: org.id,
    wsId: org.workspaces[0].id,
    h: {
      Authorization: `Bearer ${res.body.data.accessToken}`,
      'X-Organization-Id': org.id,
      'X-Workspace-Id': org.workspaces[0].id,
    },
  };
}

async function agent(t: Tenant, status: string, mode = 'APPROVAL_REQUIRED', name = `agent-${++seq}`) {
  const r = await request(app).post('/api/v1/ai/agents').set(t.h).send({
    name,
    executionMode: mode,
    systemInstructions: 'You are a careful sales assistant for tests.',
    allowlistedTools: ['send_email'],
  });
  expect(r.status).toBe(201);
  await prisma.aIAgent.update({ where: { id: r.body.data.id }, data: { status: status as never } });
  return r.body.data.id as string;
}

/** Retires every agent of the tenant so each test controls exactly which agents are eligible. */
const retireAgents = (t: Tenant) =>
  prisma.aIAgent.updateMany({ where: { organizationId: t.orgId }, data: { status: 'ARCHIVED' } });

async function conversation(t: Tenant) {
  const n = ++seq;
  const email = `buyer-${n}-${runId}@example.com`;
  const contact = await prisma.contact.create({ data: { organizationId: t.orgId, workspaceId: t.wsId, firstName: 'Lee', email } });
  const conv = await prisma.conversation.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      contactId: contact.id,
      channel: 'email',
      subject: 'Pricing',
      externalThreadId: `thread-${n}-${runId}`,
      status: 'OPEN',
      lastMessageAt: new Date(),
    },
  });
  await prisma.message.create({
    data: { organizationId: t.orgId, conversationId: conv.id, senderType: 'CONTACT', direction: 'INBOUND', bodyText: 'Hello, pricing please?' },
  });
  return { conv, email };
}

const draft = (t: Tenant, conversationId: string, agentId?: string) =>
  request(app).post('/api/v1/ai/replies/generate').set(t.h).send({ conversationId, ...(agentId ? { agentId } : {}) });
const incoming = (t: Tenant, c: { conv: { externalThreadId: string | null }; email: string }, agentId?: string) =>
  request(app).post('/api/v1/ai/process-incoming').set(t.h).send({
    contactEmail: c.email,
    bodyText: 'Can you send pricing details?',
    externalThreadId: c.conv.externalThreadId,
    ...(agentId ? { agentId } : {}),
  });
const takeOver = (t: Tenant, conversationId: string) =>
  request(app).post(`/api/v1/conversations/${conversationId}/assign`).set(t.h).send({ assignedToId: t.userId });
const close = (t: Tenant, conversationId: string) =>
  request(app).patch(`/api/v1/conversations/${conversationId}`).set(t.h).send({ status: 'CLOSED' });
const credits = async (t: Tenant) => (await prisma.subscription.findUnique({ where: { organizationId: t.orgId } }))!.creditsRemaining;
const counts = async (conversationId: string) => ({
  outbound: await prisma.message.count({ where: { conversationId, direction: 'OUTBOUND' } }),
  approvals: await prisma.approvalRequest.count({ where: { conversationId } }),
  drafts: await prisma.aIReplyDraft.count({ where: { conversationId } }),
  status: (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status,
});
const pendingApproval = (t: Tenant, conversationId: string) =>
  prisma.approvalRequest.create({
    data: { organizationId: t.orgId, workspaceId: t.wsId, conversationId, proposedReply: 'Here is our pricing.', status: 'PENDING' },
  });

beforeAll(async () => {
  A = await register('a');
  B = await register('b');
});
beforeEach(() => {
  state.sends.length = 0;
  state.sendFails = false;
  state.sendUnknown = false;
  state.aiFails = false;
  state.aiCalls = 0;
  state.safeToAutoSend = true;
  state.duringGeneration = null;
  state.duringSend = null;
  state.sendFinishedAt = 0;
});
afterAll(async () => {
  for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
});

describe('Draft AI Reply is draft-only', () => {
  it.each(['SUGGEST_ONLY', 'APPROVAL_REQUIRED', 'AUTONOMOUS'])('%s agent: draft saved, nothing queued or sent, 1 credit', async (mode) => {
    await retireAgents(A);
    const agentId = await agent(A, 'ACTIVE', mode);
    const { conv } = await conversation(A);
    const before = await credits(A);

    const r = await draft(A, conv.id);

    expect(r.status).toBe(201);
    expect(r.body.data.autonomousOutcome).toBe('DRAFT_ONLY');
    expect(r.body.data.approvalRequest).toBeNull();
    expect(r.body.data.draft.agentId).toBe(agentId);
    expect(state.sends).toHaveLength(0);
    expect(await counts(conv.id)).toEqual({ outbound: 0, approvals: 0, drafts: 1, status: 'OPEN' });
    expect(await credits(A)).toBe(before - 1);
  });

  it('refuses a closed conversation before spending credits', async () => {
    const { conv } = await conversation(A);
    await close(A, conv.id);
    const before = await credits(A);
    const r = await draft(A, conv.id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONVERSATION_CLOSED');
    expect(state.aiCalls).toBe(0);
    expect(await credits(A)).toBe(before);
  });

  it('still drafts for the person who took the conversation over', async () => {
    const { conv } = await conversation(A);
    await takeOver(A, conv.id);
    const r = await draft(A, conv.id);
    expect(r.status).toBe(201);
    expect(r.body.data.autonomousOutcome).toBe('DRAFT_ONLY');
    expect(state.sends).toHaveLength(0);
  });

  it('a provider failure costs nothing and leaves no draft', async () => {
    const { conv } = await conversation(A);
    const before = await credits(A);
    state.aiFails = true;
    const r = await draft(A, conv.id);
    // The fake engine bypasses the transport's safe-error mapping (502 AI_PROVIDER_ERROR), so only the failure is asserted.
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(await credits(A)).toBe(before);
    expect(await counts(conv.id)).toEqual({ outbound: 0, approvals: 0, drafts: 0, status: 'OPEN' });
  });
});

describe('Automatic replies by execution mode', () => {
  it('SUGGEST_ONLY: draft only', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'SUGGEST_ONLY');
    const c = await conversation(A);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('SUGGESTED');
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 0, approvals: 0, drafts: 1 });
  });

  it('APPROVAL_REQUIRED: one pending approval, AWAITING_APPROVAL, no send', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'APPROVAL_REQUIRED');
    const c = await conversation(A);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('QUEUED_FOR_APPROVAL');
    expect(state.sends).toHaveLength(0);
    expect(await counts(c.conv.id)).toEqual({ outbound: 0, approvals: 1, drafts: 1, status: 'AWAITING_APPROVAL' });
  });

  it('AUTONOMOUS (ACTIVE): sends exactly once', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('SENT_AUTONOMOUSLY');
    expect(state.sends).toHaveLength(1);
    expect(await counts(c.conv.id)).toEqual({ outbound: 1, approvals: 0, drafts: 1, status: 'WAITING_FOR_CUSTOMER' });
  });

  it('AUTONOMOUS (TESTING): capped at approval, never sends', async () => {
    await retireAgents(A);
    await agent(A, 'TESTING', 'AUTONOMOUS');
    const c = await conversation(A);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('QUEUED_FOR_APPROVAL');
    expect(state.sends).toHaveLength(0);
  });

  it('AI failure: no credit, no draft, no approval', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    const before = await credits(A);
    state.aiFails = true;
    const r = await incoming(A, c);
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(await credits(A)).toBe(before);
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 0, approvals: 0, drafts: 0 });
  });
});

describe('Human takeover', () => {
  it('a taken-over conversation gets no AI run, no credit and no send', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    await takeOver(A, c.conv.id);
    const before = await credits(A);
    const r = await incoming(A, c);
    expect(r.status).toBe(201);
    expect(r.body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(state.aiCalls).toBe(0);
    expect(await credits(A)).toBe(before);
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 0, approvals: 0, drafts: 0 });
  });

  it('takeover during generation stops the autonomous send', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    state.duringGeneration = () => takeOver(A, c.conv.id);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(state.sends).toHaveLength(0);
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 0, approvals: 0 });
  });

  it('takeover during generation stops the approval from being queued', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'APPROVAL_REQUIRED');
    const c = await conversation(A);
    state.duringGeneration = () => takeOver(A, c.conv.id);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(await counts(c.conv.id)).toMatchObject({ approvals: 0, status: 'OPEN' });
  });

  it('takeover during an in-flight send commits at once; the reply reserved before it completes; no later AI reply', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    let takeover: Promise<number> | null = null;
    state.duringSend = () => {
      takeover ??= takeOver(A, c.conv.id).then((res) => (expect(res.status).toBe(200), Date.now()));
    };
    const r = await incoming(A, c);
    const takeoverDoneAt = await takeover!;
    expect(r.body.data.outcome).toBe('SENT_AUTONOMOUSLY');
    // G10.2: no lock is held during the provider call, so the takeover does not wait. The reply was
    // decided (reserved) before the takeover committed, so it completes; recording it keeps the owner.
    expect(takeoverDoneAt).toBeLessThan(state.sendFinishedAt);
    expect(state.sends).toHaveLength(1);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.conv.id } })).assignedToId).not.toBeNull();

    // Once taken over, the next inbound message gets no AI reply.
    const next = await incoming(A, c);
    expect(next.body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(state.sends).toHaveLength(1);
  });

  it('unassigning returns control to AI and is audited', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    await takeOver(A, c.conv.id);
    const release = await request(app)
      .post(`/api/v1/conversations/${c.conv.id}/assign`)
      .set(A.h)
      .send({ assignedToId: null, reason: 'Back to AI' });
    expect(release.status).toBe(200);
    const audit = await prisma.conversationAssignment.findMany({ where: { conversationId: c.conv.id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.assignedToId)).toEqual([A.userId, null]);
    expect(audit[1].assignedById).toBe(A.userId);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('SENT_AUTONOMOUSLY');
  });
});

describe('Closed conversations', () => {
  it('closure during generation stops the autonomous send and keeps it CLOSED', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    state.duringGeneration = () => close(A, c.conv.id);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('CONVERSATION_CLOSED');
    expect(state.sends).toHaveLength(0);
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 0, approvals: 0, status: 'CLOSED' });
  });

  it('closure during generation stops the approval and does not reopen it', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'APPROVAL_REQUIRED');
    const c = await conversation(A);
    state.duringGeneration = () => close(A, c.conv.id);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('CONVERSATION_CLOSED');
    expect(await counts(c.conv.id)).toMatchObject({ approvals: 0, status: 'CLOSED' });
  });

  it('close during an in-flight send commits at once and the conversation ends CLOSED', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    let closing: Promise<number> | null = null;
    state.duringSend = () => {
      closing ??= close(A, c.conv.id).then((res) => (expect(res.status).toBe(200), Date.now()));
    };
    const r = await incoming(A, c);
    expect(await closing!).toBeLessThan(state.sendFinishedAt);
    expect(r.body.data.outcome).toBe('SENT_AUTONOMOUSLY');
    expect(await counts(c.conv.id)).toMatchObject({ outbound: 1, status: 'CLOSED' });
  });

  it('a pending approval cannot be sent into a closed conversation and stays PENDING', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await close(A, conv.id);
    const r = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONVERSATION_CLOSED');
    expect(state.sends).toHaveLength(0);
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe('PENDING');
  });
});

describe('Agent selection (shared by drafts and automatic replies)', () => {
  const usedAgent = async (t: Tenant) => {
    const { conv } = await conversation(t);
    const r = await draft(t, conv.id);
    expect(r.status).toBe(201);
    return r.body.data.draft.agentId as string | null;
  };

  it('ACTIVE beats a newer TESTING and a newer DRAFT agent', async () => {
    await retireAgents(A);
    const active = await agent(A, 'ACTIVE');
    await agent(A, 'TESTING');
    await agent(A, 'DRAFT');
    expect(await usedAgent(A)).toBe(active);
  });

  it('the most recently updated ACTIVE agent wins', async () => {
    await retireAgents(A);
    const older = await agent(A, 'ACTIVE');
    await agent(A, 'ACTIVE');
    await new Promise((r) => setTimeout(r, 10));
    await prisma.aIAgent.update({ where: { id: older }, data: { name: 'touched' } });
    expect(await usedAgent(A)).toBe(older);
  });

  it('TESTING is used only when no ACTIVE agent exists', async () => {
    await retireAgents(A);
    const testing = await agent(A, 'TESTING');
    await agent(A, 'DRAFT');
    expect(await usedAgent(A)).toBe(testing);
  });

  it('DRAFT, PAUSED and ARCHIVED agents are never selected', async () => {
    await retireAgents(A);
    await agent(A, 'DRAFT');
    await agent(A, 'PAUSED');
    await agent(A, 'ARCHIVED');
    expect(await usedAgent(A)).toBeNull();
  });

  it('automatic replies pick the same agent as drafts', async () => {
    await retireAgents(A);
    const active = await agent(A, 'ACTIVE', 'APPROVAL_REQUIRED');
    await agent(A, 'DRAFT', 'AUTONOMOUS');
    const c = await conversation(A);
    const r = await incoming(A, c);
    expect(r.body.data.draft.agentId).toBe(active);
    expect(state.sends).toHaveLength(0);
  });

  it('an explicit DRAFT agent is refused on both paths; another tenant\'s agent is not found', async () => {
    await retireAgents(A);
    const draftAgent = await agent(A, 'DRAFT', 'AUTONOMOUS');
    const foreign = await agent(B, 'ACTIVE');
    const c = await conversation(A);
    const before = await credits(A);
    const d = await draft(A, c.conv.id, draftAgent);
    const l = await incoming(A, c, draftAgent);
    const x = await draft(A, c.conv.id, foreign);
    expect([d.status, d.body.error.code]).toEqual([409, 'AGENT_NOT_ELIGIBLE']);
    expect([l.status, l.body.error.code]).toEqual([409, 'AGENT_NOT_ELIGIBLE']);
    expect(x.status).toBe(404);
    expect(state.aiCalls).toBe(0);
    expect(await credits(A)).toBe(before);
  });
});

describe('Approvals and delivery', () => {
  it('concurrent approvals send exactly once', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    const rs = await Promise.all(
      [1, 2, 3].map(() => request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({}))
    );
    expect(rs.map((r) => r.status).sort()).toEqual([200, 404, 404]);
    expect(state.sends).toHaveLength(1);
    expect(await prisma.approvalDecision.count({ where: { approvalRequestId: approval.id } })).toBe(1);
    expect(await counts(conv.id)).toMatchObject({ outbound: 1, status: 'WAITING_FOR_CUSTOMER' });
    const again = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({});
    expect(again.status).toBe(404);
    expect(state.sends).toHaveLength(1);
  });

  it('web and external-API approvals of the same reply cannot both send', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    const key = await request(app).post('/api/v1/api-keys').set(A.h).send({ name: `k-${runId}`, scopes: ['inbox:approve'] });
    expect(key.status).toBe(201);
    const rs = await Promise.all([
      request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({}),
      request(app).post(`/api/external/v1/replies/${approval.id}/approve`).set('X-API-Key', key.body.data.plaintextKey).send({}),
    ]);
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(state.sends).toHaveLength(1);
  });

  it('a failed delivery leaves the approval PENDING and a retry sends once', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    state.sendFails = true;
    const failed = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({ editedReply: 'Edited pricing.' });
    expect(failed.status).toBe(200);
    expect(failed.body.data.delivered).toBe(false);
    expect(failed.body.data.approval.status).toBe('PENDING');
    expect(await prisma.approvalDecision.count({ where: { approvalRequestId: approval.id } })).toBe(0);
    expect(await counts(conv.id)).toMatchObject({ outbound: 0, status: 'OPEN' });

    state.sendFails = false;
    const retried = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({ editedReply: 'Edited pricing.' });
    expect(retried.body.data.delivered).toBe(true);
    expect(retried.body.data.approval.status).toBe('EDITED_AND_APPROVED');
    expect(state.sends).toEqual([expect.objectContaining({ body: 'Edited pricing.' })]);
    expect(await counts(conv.id)).toMatchObject({ outbound: 1 });
  });

  it('an unknown delivery outcome is never auto-retried and warns before re-approval', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    state.sendUnknown = true;
    const r = await approve(A, approval.id);
    expect(r.body.data).toMatchObject({ delivered: false, outcomeUnknown: true });
    expect(r.body.data.deliveryNote).toContain('Sent folder');
    // Held claimed until reconciled in every flag state (G10.2), so a second approval cannot send a second copy.
    expect(await approvalStatus(approval.id)).toBe('APPROVED');

    const direct = await getChannelAdapter('email').sendMessage({
      organizationId: A.orgId, workspaceId: A.wsId, channel: 'email', recipientAddress: 'x@example.com',
      bodyText: 'hi', idempotencyKey: `unknown-${runId}`,
    });
    expect(direct).toMatchObject({ retryable: false, outcomeUnknown: true, failureCode: 'PROVIDER_OUTCOME_UNKNOWN' });
  });

  it('duplicate outbound requests with one idempotency key send once', async () => {
    const { conv } = await conversation(A);
    const key = `dup-${runId}`;
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        deliverReplyGuarded({ conversationId: conv.id, sender: 'AI_AUTONOMOUS', bodyText: 'Once only', idempotencyKey: key })
      )
    );
    // Legacy callers wait on the row lock (ALREADY_SENT); outbox callers do not wait (IN_PROGRESS).
    expect(results.filter((r) => r.outcome === 'SENT')).toHaveLength(1);
    expect(results.every((r) => ['SENT', 'ALREADY_SENT', 'DELIVERY_IN_PROGRESS'].includes(r.outcome))).toBe(true);
    expect(state.sends).toHaveLength(1);
    expect(await counts(conv.id)).toMatchObject({ outbound: 1 });
  });
});

/** A second person in tenant A (SALES_MANAGER: may approve and assign). */
async function secondMember(): Promise<Tenant> {
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: A.orgId, userId: B.userId } },
    update: {},
    create: { organizationId: A.orgId, userId: B.userId, role: 'SALES_MANAGER' },
  });
  return { ...B, orgId: A.orgId, wsId: A.wsId, h: { ...B.h, 'X-Organization-Id': A.orgId, 'X-Workspace-Id': A.wsId } };
}
const assignTo = (t: Tenant, conversationId: string, userId: string | null) =>
  request(app).post(`/api/v1/conversations/${conversationId}/assign`).set(t.h).send({ assignedToId: userId });
const approve = (t: Tenant, id: string, body: Record<string, unknown> = {}) =>
  request(app).post(`/api/v1/ai/approvals/${id}/approve`).set(t.h).send(body);
const approvalStatus = async (id: string) => (await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status;

describe('Ownership and AI control (current model: assignment is the control switch)', () => {
  it('ordinary assignment pauses AI; reassignment keeps it paused; unassignment resumes it; every step is audited', async () => {
    const other = await secondMember();
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);

    await assignTo(A, c.conv.id, A.userId);
    expect((await incoming(A, c)).body.data.outcome).toBe('HUMAN_TAKEOVER');
    await assignTo(A, c.conv.id, other.userId);
    expect((await incoming(A, c)).body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(state.aiCalls).toBe(0);

    await assignTo(A, c.conv.id, null);
    expect((await incoming(A, c)).body.data.outcome).toBe('SENT_AUTONOMOUSLY');

    const audit = await prisma.conversationAssignment.findMany({ where: { conversationId: c.conv.id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.assignedToId)).toEqual([A.userId, other.userId, null]);
    const titles = (await prisma.activityEvent.findMany({ where: { conversationId: c.conv.id, eventType: 'CONVERSATION_ASSIGNED' }, orderBy: { createdAt: 'asc' } })).map((e) => e.title);
    expect(titles.at(-1)).toBe('Unassigned conversation (control returned to AI)');
    expect(titles[0]).toContain('automatic AI replies paused');
  });
});

describe('Approval invalidation after human takeover', () => {
  it('takeover before approval: refused without override, stays PENDING, nothing sent', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await takeOver(A, conv.id);
    const r = await approve(A, approval.id);
    expect([r.status, r.body.error.code]).toEqual([409, 'APPROVAL_STALE_AFTER_TAKEOVER']);
    expect(state.sends).toHaveLength(0);
    expect(await approvalStatus(approval.id)).toBe('PENDING');
  });

  it('the owner can send it with an explicit, audited override', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await takeOver(A, conv.id);
    const r = await approve(A, approval.id, { overrideTakeover: true });
    expect(r.body.data.delivered).toBe(true);
    expect(state.sends).toHaveLength(1);
    const decision = await prisma.approvalDecision.findFirstOrThrow({ where: { approvalRequestId: approval.id } });
    expect(decision.reason).toContain('override');
    expect(decision.reviewerId).toBe(A.userId);
  });

  it('someone other than the owner cannot override', async () => {
    const other = await secondMember();
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await takeOver(A, conv.id);
    const r = await approve(other, approval.id, { overrideTakeover: true });
    expect([r.status, r.body.error.code]).toEqual([403, 'TAKEOVER_OVERRIDE_FORBIDDEN']);
    expect(state.sends).toHaveLength(0);
    expect(await approvalStatus(approval.id)).toBe('PENDING');
  });

  it('stays stale after control returns to AI; then any approver may override explicitly', async () => {
    const other = await secondMember();
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await new Promise((r) => setTimeout(r, 5));
    await takeOver(A, conv.id);
    await assignTo(A, conv.id, null);
    expect((await approve(other, approval.id)).status).toBe(409);
    const r = await approve(other, approval.id, { overrideTakeover: true });
    expect(r.body.data.delivered).toBe(true);
    expect(state.sends).toHaveLength(1);
  });

  it('API-key and MCP approvals carry no person, so they can never override a takeover', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    await takeOver(A, conv.id);
    const key = await request(app).post('/api/v1/api-keys').set(A.h).send({ name: `k2-${runId}`, scopes: ['inbox:approve'] });
    const r = await request(app)
      .post(`/api/external/v1/replies/${approval.id}/approve`)
      .set('X-API-Key', key.body.data.plaintextKey)
      .send({ overrideTakeover: true });
    expect(r.status).toBe(409);

    const mcp = await request(app)
      .post('/api/mcp')
      .set('X-API-Key', key.body.data.plaintextKey)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'approve_reply', arguments: { id: approval.id } } });
    expect(mcp.status).toBe(409);
    expect(mcp.body.error.data.code).toBe('APPROVAL_STALE_AFTER_TAKEOVER');
    expect(state.sends).toHaveLength(0);
    expect(await approvalStatus(approval.id)).toBe('PENDING');
  });

  it('approval before takeover: sent once, a later takeover changes nothing', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    expect((await approve(A, approval.id)).body.data.delivered).toBe(true);
    await takeOver(A, conv.id);
    expect((await approve(A, approval.id)).status).toBe(404);
    expect(state.sends).toHaveLength(1);
  });

  it('takeover during an in-flight approval send commits at once; the approved reply completes once', async () => {
    const { conv } = await conversation(A);
    const approval = await pendingApproval(A, conv.id);
    let takeover: Promise<number> | null = null;
    state.duringSend = () => {
      takeover ??= takeOver(A, conv.id).then((res) => (expect(res.status).toBe(200), Date.now()));
    };
    const r = await approve(A, approval.id);
    expect(r.body.data.delivered).toBe(true);
    expect(await takeover!).toBeLessThan(state.sendFinishedAt);
    expect(state.sends).toHaveLength(1);
  });

  it('concurrent takeover and approval: either sent before the takeover, or refused with nothing sent', async () => {
    for (let i = 0; i < 6; i++) {
      state.sends.length = 0;
      const { conv } = await conversation(A);
      const approval = await pendingApproval(A, conv.id);
      const [a] = await Promise.all([approve(A, approval.id), takeOver(A, conv.id)]);
      console.log(`[race] approve-vs-takeover run ${i}: approve=${a.status}`);
      if (a.status === 200) {
        expect(a.body.data.delivered).toBe(true);
        expect(state.sends).toHaveLength(1);
      } else {
        expect(a.body.error.code).toBe('APPROVAL_STALE_AFTER_TAKEOVER');
        expect(state.sends).toHaveLength(0);
        expect(await approvalStatus(approval.id)).toBe('PENDING');
      }
    }
  });
});

describe('Reopening', () => {
  it.each([
    ['CLOSED', 'OPEN'],
    ['RESOLVED', 'OPEN'],
    ['ARCHIVED', 'OPEN'],
    ['SNOOZED', 'OPEN'],
    ['WAITING_FOR_CUSTOMER', 'OPEN'],
    ['OPEN', 'OPEN'],
    ['PENDING', 'PENDING'],
    ['WAITING_FOR_TEAM', 'WAITING_FOR_TEAM'],
    ['AWAITING_APPROVAL', 'AWAITING_APPROVAL'],
    ['FOLLOW_UP_REQUIRED', 'FOLLOW_UP_REQUIRED'],
  ])('rule: a customer reply to %s leaves it %s', (from, to) => {
    expect(statusAfterCustomerReply(from)).toBe(to);
  });

  it.each(['CLOSED', 'ARCHIVED'])('customer reply to a %s conversation reopens it and AI answers', async (status) => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    await prisma.conversation.update({ where: { id: c.conv.id }, data: { status: status as never } });
    const r = await incoming(A, c);
    expect(r.body.data.conversationId).toBe(c.conv.id);
    expect(r.body.data.outcome).toBe('SENT_AUTONOMOUSLY');
    expect(state.sends).toHaveLength(1);
  });

  it('a customer reply keeps AWAITING_APPROVAL instead of resetting it', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'APPROVAL_REQUIRED');
    const c = await conversation(A);
    await incoming(A, c);
    await incoming(A, c);
    expect((await counts(c.conv.id)).status).toBe('AWAITING_APPROVAL');
  });

  it('manual reopening makes the conversation draftable and AI-answerable again', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    await close(A, c.conv.id);
    expect((await draft(A, c.conv.id)).status).toBe(409);
    await request(app).patch(`/api/v1/conversations/${c.conv.id}`).set(A.h).send({ status: 'OPEN' });
    expect((await draft(A, c.conv.id)).status).toBe(201);
    expect((await incoming(A, c)).body.data.outcome).toBe('SENT_AUTONOMOUSLY');
  });

  it('reopening keeps a human takeover: reopened, but no AI', async () => {
    await retireAgents(A);
    await agent(A, 'ACTIVE', 'AUTONOMOUS');
    const c = await conversation(A);
    await takeOver(A, c.conv.id);
    await close(A, c.conv.id);
    const r = await incoming(A, c);
    expect(r.body.data.outcome).toBe('HUMAN_TAKEOVER');
    expect(state.aiCalls).toBe(0);
    expect(await counts(c.conv.id)).toMatchObject({ status: 'OPEN', outbound: 0 });
  });
});
