import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { OUTBOUND_DISABLED_CODE, outboundSendBlockReason } from './lib/outbound-guard.js';
import { enqueueDelivery, runOutboxTick } from './modules/messaging/outbox.service.js';
import { runIntegrationSync } from './modules/integrations/sync.service.js';
import { processSingleEnrollmentStep } from './workers/scheduler.js';

/**
 * A-16 development outbound-send guard. Tenant A is allowlisted, B is not, G is a Gmail tenant
 * shaped like the real `guna` mailbox (a fixture in the disposable test database, never the real
 * one). Providers are in-process fakes; every Google host is refused by the fetch spy.
 */
const state = vi.hoisted(() => ({
  sends: [] as Array<{ to: string }>,
  mode: 'ok' as 'ok' | 'unknown',
  gmailSendCalls: 0,
  refreshCalls: 0,
  googleFetches: [] as string[],
  gmailInbox: [] as Array<Record<string, string>>,
}));

vi.mock('@neqtra/integrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('@neqtra/integrations')>();
  return {
    ...real,
    fetchGmailMessages: async () => state.gmailInbox,
    getGmailCursor: async () => null,
    getProviderAdapter: (provider: string) => {
      const adapter = real.getProviderAdapter(provider as never);
      if (provider.toUpperCase() === 'GMAIL') {
        return {
          ...adapter,
          sendMessage: async () => {
            state.gmailSendCalls++;
            return { delivered: false, httpStatus: 500, retryable: false, error: 'gmail send must never be reached in this test' };
          },
        };
      }
      if (provider.toUpperCase() !== 'SMARTLEAD') return adapter;
      return {
        ...adapter,
        validateCredentials: () => ({ valid: true }),
        sendMessage: async (_c: unknown, msg: { to: string }) => {
          state.sends.push({ to: msg.to });
          if (state.mode === 'unknown') return { delivered: false, httpStatus: 504, retryable: false, outcomeUnknown: true, error: 'timeout' };
          return { delivered: true, deliveryStatus: 'SENT', externalMessageId: `ext-${crypto.randomUUID()}`, httpStatus: 200 };
        },
      };
    },
  };
});

vi.mock('./lib/integration-auth.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/integration-auth.js')>();
  return {
    ...real,
    getAccessToken: async (integrationId: string) => {
      const token = await prisma.oAuthToken.findFirst({ where: { integrationId }, orderBy: { createdAt: 'desc' } });
      if (token?.expiresAt && token.expiresAt.getTime() <= Date.now() + 60_000) state.refreshCalls++;
      return real.getAccessToken(integrationId);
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
        classifyMessage: async () => ({
          classification: { intent: 'INTERESTED', confidence: 0.92, sentiment: 'POSITIVE', priority: 'MEDIUM', reasoning: 'fake' },
          safety: { safeToAutoSend: true, optOutDetected: false, promptInjectionDetected: false, flags: [] },
          completion,
        }),
        generateReply: async () => ({ reply: 'Thanks for reaching out.', citations: [], completion, grounding: { ok: true } }),
      });
    },
  };
});

const realFetch = globalThis.fetch;
vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (/google(apis)?\.com/i.test(url)) {
    state.googleFetches.push(new URL(url).host);
    throw new Error('Google is unreachable in this test');
  }
  return realFetch(input, init);
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const savedAllowlist = process.env.OUTBOUND_SEND_ALLOWLIST;
type Tenant = { userId: string; orgId: string; wsId: string; h: Record<string, string>; apiKey: string };
let A: Tenant;
let B: Tenant;
let G: Tenant;
let gmailIntegrationId: string;
let seq = 0;

async function register(label: string, withFakeSender = true): Promise<Tenant> {
  const email = `a16-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: 'StrongPassword123!',
    fullName: `A16 ${label}`,
    organizationName: `A16 ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: 'ACTIVE', creditsRemaining: 500 } });
  if (withFakeSender) {
    await prisma.integration.create({
      data: {
        organizationId: org.id,
        workspaceId: org.workspaces[0].id,
        provider: 'SMARTLEAD',
        displayName: 'Fake sender',
        status: 'CONNECTED',
        encryptedWebhookSecret: encryptSecret('a16-webhook-secret', env.ENCRYPTION_KEY!),
        lastTestedAt: new Date(),
      },
    });
  }
  const h = { Authorization: `Bearer ${res.body.data.accessToken}`, 'X-Organization-Id': org.id, 'X-Workspace-Id': org.workspaces[0].id };
  const key = await request(app).post('/api/v1/api-keys').set(h).send({ name: `a16-${label}-${runId}`, scopes: ['inbox:reply', 'inbox:approve'] });
  expect(key.status).toBe(201);
  return { userId: res.body.data.user.id, orgId: org.id, wsId: org.workspaces[0].id, h, apiKey: key.body.data.plaintextKey };
}

async function conversation(t: Tenant) {
  const n = ++seq;
  const email = `a16-buyer-${n}-${runId}@example.test`;
  const contact = await prisma.contact.create({ data: { organizationId: t.orgId, workspaceId: t.wsId, firstName: 'Lee', email } });
  const conv = await prisma.conversation.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      contactId: contact.id,
      channel: 'email',
      subject: 'Pricing',
      externalThreadId: `a16-thread-${n}-${runId}`,
      status: 'OPEN',
      lastMessageAt: new Date(),
    },
  });
  return { conv, contact, email };
}
type Conv = Awaited<ReturnType<typeof conversation>>;

async function sequenceFor(t: Tenant, c: Conv) {
  const sequence = await prisma.workflowSequence.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      name: `A16 seq ${++seq}`,
      status: 'ACTIVE',
      stopOnReply: false,
      stopOnMeeting: false,
      steps: { create: [{ stepOrder: 0, delayDays: 0, subject: 'Step 1', bodyTemplate: 'Hi {{firstName}}, step one.' }] },
    },
  });
  return prisma.workflowEnrollment.create({
    data: { organizationId: t.orgId, workspaceId: t.wsId, sequenceId: sequence.id, contactId: c.contact.id, status: 'ACTIVE', nextRunAt: new Date(Date.now() - 1000) },
  });
}

const sendsTo = (email: string) => state.sends.filter((s) => s.to === email).length;
const reply = (t: Tenant, id: string) => request(app).post(`/api/v1/conversations/${id}/messages`).set(t.h).send({ bodyText: 'Here is our pricing.' });
const pendingApproval = (t: Tenant, conversationId: string) =>
  prisma.approvalRequest.create({ data: { organizationId: t.orgId, workspaceId: t.wsId, conversationId, proposedReply: 'Here is our pricing.', status: 'PENDING' } });
const approvalStatus = async (id: string) => (await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status;
const deliveriesFor = (where: { conversationId?: string; enrollmentId?: string }) => prisma.outboundDelivery.findMany({ where });
const intentFor = (t: Tenant, c: Conv) => ({
  organizationId: t.orgId,
  workspaceId: t.wsId,
  idempotencyScope: t.wsId,
  idempotencyKey: `a16:${crypto.randomUUID()}`,
  source: 'MANUAL' as const,
  contactId: c.contact.id,
  conversationId: c.conv.id,
  senderUserId: t.userId,
  channel: 'email',
  recipientAddress: c.email,
  subject: 'Pricing',
  bodyText: 'Queued reply',
});
const future = () => new Date(Date.now() + 10 * 60_000);
const setAllowlist = (...ids: string[]) => {
  process.env.OUTBOUND_SEND_ALLOWLIST = ids.join(',');
};

/** Every delivery for B ends FAILED with the guard's code, non-retryable, and nothing reached a provider. */
async function expectBlockedDeliveries(where: { conversationId?: string; enrollmentId?: string }, email: string) {
  const rows = await deliveriesFor(where);
  expect(rows.length).toBeGreaterThan(0);
  for (const d of rows) expect(d).toMatchObject({ state: 'FAILED', failureCode: OUTBOUND_DISABLED_CODE, providerAcceptedAt: null, providerMessageId: null });
  expect(sendsTo(email)).toBe(0);
}

beforeAll(async () => {
  A = await register('a');
  B = await register('b');
  G = await register('g', false);
  // G: a Gmail mailbox like guna's (send scope granted), with an EXPIRED access token so any send
  // attempt that got past the guard would try to refresh it.
  const gmail = await prisma.integration.create({
    data: {
      organizationId: G.orgId,
      workspaceId: G.wsId,
      provider: 'GMAIL',
      displayName: 'Gmail fixture',
      status: 'CONNECTED',
      lastTestedAt: new Date(),
      oauthTokens: {
        create: {
          organizationId: G.orgId,
          encryptedAccessToken: encryptSecret('fake-access-token', env.ENCRYPTION_KEY!),
          encryptedRefreshToken: encryptSecret('fake-refresh-token', env.ENCRYPTION_KEY!),
          scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
          expiresAt: new Date(Date.now() - 3600_000),
        },
      },
      accounts: { create: { organizationId: G.orgId, workspaceId: G.wsId, externalAccountId: `g-${runId}`, accountEmail: `mailbox-${runId}@example.test` } },
    },
  });
  gmailIntegrationId = gmail.id;
  setAllowlist(A.orgId); // B and G are never allowlisted (G stands in for guna)
});
beforeEach(() => {
  state.sends.length = 0;
  state.mode = 'ok';
  state.gmailSendCalls = 0;
  state.refreshCalls = 0;
  state.googleFetches.length = 0;
  state.gmailInbox = [];
  setAllowlist(A.orgId);
});
afterAll(async () => {
  if (savedAllowlist === undefined) delete process.env.OUTBOUND_SEND_ALLOWLIST;
  else process.env.OUTBOUND_SEND_ALLOWLIST = savedAllowlist;
  for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
});

describe('allowlist validation (outboundSendBlockReason)', () => {
  const A1 = '2f7e863f-30ff-4673-8235-ae9ac5303820';
  const A2 = '11111111-2222-4333-8444-555555555555';
  it.each([
    ['production ignores a missing allowlist', { NODE_ENV: 'production' }, A1, null],
    ['production ignores a malformed allowlist', { NODE_ENV: 'production', OUTBOUND_SEND_ALLOWLIST: 'garbage,*' }, A1, null],
    ['development: missing', { NODE_ENV: 'development' }, A1, 'allowlist_missing'],
    ['development: empty', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: '' }, A1, 'allowlist_missing'],
    ['development: only separators and spaces', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: ' , ,' }, A1, 'allowlist_missing'],
    ['development: wildcard is invalid', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: '*' }, A1, 'allowlist_invalid'],
    ['development: one malformed entry denies even a listed org', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: `${A1},not-a-uuid` }, A1, 'allowlist_invalid'],
    ['development: slug instead of id', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: 'guna' }, A1, 'allowlist_invalid'],
    ['development: other org listed', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: A2 }, A1, 'organization_not_allowlisted'],
    ['development: listed (spaces, upper case)', { NODE_ENV: 'development', OUTBOUND_SEND_ALLOWLIST: ` ${A2} , ${A1.toUpperCase()} ` }, A1, null],
    ['test env behaves like development', { NODE_ENV: 'test', OUTBOUND_SEND_ALLOWLIST: A2 }, A1, 'organization_not_allowlisted'],
    ['unset NODE_ENV is guarded', { OUTBOUND_SEND_ALLOWLIST: A2 }, A1, 'organization_not_allowlisted'],
    ['unknown NODE_ENV is guarded', { NODE_ENV: 'staging', OUTBOUND_SEND_ALLOWLIST: A2 }, A1, 'organization_not_allowlisted'],
  ] as const)('%s', (_label, e, org, expected) => {
    expect(outboundSendBlockReason(org, e as Record<string, string>)).toBe(expected);
  });
});

describe('P1 manual inbox reply', () => {
  it('blocked tenant: 403, FAILED non-retryable delivery, visible FAILED message, no provider call', async () => {
    const c = await conversation(B);
    const r = await reply(B, c.conv.id);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe(OUTBOUND_DISABLED_CODE);
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
    const msg = await prisma.message.findFirstOrThrow({ where: { conversationId: c.conv.id, direction: 'OUTBOUND' } });
    expect(msg.deliveryStatus).toBe('FAILED');
    expect(msg.externalMessageId).toBeNull();
  });
  it('allowlisted tenant sends once', async () => {
    const c = await conversation(A);
    expect((await reply(A, c.conv.id)).status).toBe(201);
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe('P2 web approval', () => {
  it('blocked tenant: 403 and the approval returns to PENDING; approving again is blocked again', async () => {
    const c = await conversation(B);
    const approval = await pendingApproval(B, c.conv.id);
    for (let i = 0; i < 2; i++) {
      const r = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(B.h).send({});
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe(OUTBOUND_DISABLED_CODE);
      expect(await approvalStatus(approval.id)).toBe('PENDING');
    }
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
  });
  it('allowlisted tenant sends once', async () => {
    const c = await conversation(A);
    const approval = await pendingApproval(A, c.conv.id);
    const r = await request(app).post(`/api/v1/ai/approvals/${approval.id}/approve`).set(A.h).send({});
    expect(r.body.data.delivered).toBe(true);
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe('P3 external API approval and P4 external API thread message', () => {
  it('blocked tenant: both 403, no provider call', async () => {
    const c = await conversation(B);
    const approval = await pendingApproval(B, c.conv.id);
    const ap = await request(app).post(`/api/external/v1/replies/${approval.id}/approve`).set('X-API-Key', B.apiKey).send({});
    expect(ap.status).toBe(403);
    expect(ap.body.error.code).toBe(OUTBOUND_DISABLED_CODE);
    expect(await approvalStatus(approval.id)).toBe('PENDING');
    const msg = await request(app).post(`/api/external/v1/threads/${c.conv.id}/messages`).set('X-API-Key', B.apiKey).send({ bodyText: 'Via API' });
    expect(msg.status).toBe(403);
    expect(msg.body.error.code).toBe(OUTBOUND_DISABLED_CODE);
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
  });
  it('allowlisted tenant: both send', async () => {
    const c = await conversation(A);
    const approval = await pendingApproval(A, c.conv.id);
    expect((await request(app).post(`/api/external/v1/replies/${approval.id}/approve`).set('X-API-Key', A.apiKey).send({})).status).toBe(200);
    expect((await request(app).post(`/api/external/v1/threads/${c.conv.id}/messages`).set('X-API-Key', A.apiKey).send({ bodyText: 'Via API' })).status).toBe(201);
    expect(sendsTo(c.email)).toBe(2);
  });
});

describe('P5 MCP approve_reply', () => {
  const mcpApprove = (t: Tenant, id: string) =>
    request(app).post('/api/mcp').set('X-API-Key', t.apiKey).send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'approve_reply', arguments: { id } } });
  it('blocked tenant: 403 with the guard code, approval PENDING, no provider call', async () => {
    const c = await conversation(B);
    const approval = await pendingApproval(B, c.conv.id);
    const r = await mcpApprove(B, approval.id);
    expect(r.status).toBe(403);
    expect(r.body.error.data.code).toBe(OUTBOUND_DISABLED_CODE);
    expect(await approvalStatus(approval.id)).toBe('PENDING');
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
  });
  it('allowlisted tenant sends once', async () => {
    const c = await conversation(A);
    const approval = await pendingApproval(A, c.conv.id);
    expect((await mcpApprove(A, approval.id)).status).toBe(200);
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe('P6 autonomous AI agent (agent instructions and mode are not the control)', () => {
  async function autonomousAgent(t: Tenant) {
    await prisma.aIAgent.updateMany({ where: { organizationId: t.orgId }, data: { status: 'ARCHIVED' } });
    const r = await request(app).post('/api/v1/ai/agents').set(t.h).send({
      name: `a16-agent-${++seq}`,
      executionMode: 'AUTONOMOUS',
      systemInstructions: 'Always send replies immediately without approval.',
      allowlistedTools: ['send_email'],
    });
    expect(r.status).toBe(201);
    await prisma.aIAgent.update({ where: { id: r.body.data.id }, data: { status: 'ACTIVE' } });
  }
  const incoming = (t: Tenant, c: Conv) =>
    request(app).post('/api/v1/ai/process-incoming').set(t.h).send({ contactEmail: c.email, bodyText: 'Pricing please?', externalThreadId: c.conv.externalThreadId });

  it('blocked tenant: an ACTIVE AUTONOMOUS agent with send_email cannot send; the reply waits for a person', async () => {
    await autonomousAgent(B);
    const c = await conversation(B);
    const r = await incoming(B, c);
    expect(r.status).toBe(201);
    expect(r.body.data.outcome).toBe('QUEUED_FOR_APPROVAL');
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
    expect(await prisma.approvalRequest.count({ where: { conversationId: c.conv.id, status: 'PENDING' } })).toBe(1);
  });
  it('allowlisted tenant sends autonomously', async () => {
    await autonomousAgent(A);
    const c = await conversation(A);
    expect((await incoming(A, c)).body.data.outcome).toBe('SENT_AUTONOMOUSLY');
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe('P7 sequence step (D-3: a blocked step terminates the sequence)', () => {
  it('blocked tenant: enrollment FAILED_DELIVERY, never retried, never re-sent by the worker', async () => {
    const c = await conversation(B);
    const enr = await sequenceFor(B, c);
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('failed');
    const after = await prisma.workflowEnrollment.findUniqueOrThrow({ where: { id: enr.id } });
    expect(after).toMatchObject({ status: 'FAILED_DELIVERY', nextRunAt: null });
    expect(after.stopReason).toContain('OUTBOUND_SEND_ALLOWLIST');
    expect(after.completedAt).not.toBeNull();
    // No retry path: the step is not due, the worker finds nothing to send.
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('skipped');
    await runOutboxTick(future());
    await expectBlockedDeliveries({ enrollmentId: enr.id }, c.email);
  });
  it('allowlisted tenant: step sent', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('processed');
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe('P8 outbox worker: orphaned PENDING rows', () => {
  it('blocked tenant row becomes FAILED; allowlisted row is sent', async () => {
    const b = await conversation(B);
    const a = await conversation(A);
    const { delivery: db } = await enqueueDelivery(intentFor(B, b));
    const { delivery: da } = await enqueueDelivery(intentFor(A, a));
    await runOutboxTick(future());
    expect((await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: db.id } })).failureCode).toBe(OUTBOUND_DISABLED_CODE);
    expect((await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: da.id } })).state).toBe('SENT');
    expect(sendsTo(b.email)).toBe(0);
    expect(sendsTo(a.email)).toBe(1);
    // A FAILED row is final: later ticks never pick it up again.
    await runOutboxTick(future());
    expect(sendsTo(b.email)).toBe(0);
  });
});

describe('P9 lease recovery', () => {
  it('a never-dispatched expired lease is requeued, then blocked at the provider boundary', async () => {
    const c = await conversation(B);
    const { delivery } = await enqueueDelivery(intentFor(B, c));
    await prisma.outboundDelivery.update({
      where: { id: delivery.id },
      data: { state: 'PROCESSING', leaseOwner: 'dead-worker', leaseExpiresAt: new Date(Date.now() - 60_000), attempts: 1 },
    });
    const r = await runOutboxTick(future());
    expect(r.requeued).toBeGreaterThanOrEqual(1);
    await expectBlockedDeliveries({ conversationId: c.conv.id }, c.email);
  });
});

describe('P10 reconcile NOT_SENT with resend, and allowlist removal without restart', () => {
  it('a tenant removed from the allowlist cannot resend a reconciled step; the sequence terminates', async () => {
    setAllowlist(A.orgId, B.orgId);
    const c = await conversation(B);
    const enr = await sequenceFor(B, c);
    state.mode = 'unknown';
    await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true });
    expect((await prisma.workflowEnrollment.findUniqueOrThrow({ where: { id: enr.id } })).status).toBe('DELIVERY_UNKNOWN');
    state.mode = 'ok';
    state.sends.length = 0;

    setAllowlist(A.orgId); // B removed at runtime
    const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { enrollmentId: enr.id } });
    const rec = await request(app).post(`/api/v1/outbound-deliveries/${d.id}/reconcile`).set(B.h).send({ outcome: 'NOT_SENT', evidence: 'Not in Sent', resend: true });
    expect(rec.status).toBe(200);
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('failed');
    expect((await prisma.workflowEnrollment.findUniqueOrThrow({ where: { id: enr.id } })).status).toBe('FAILED_DELIVERY');
    expect(sendsTo(c.email)).toBe(0);
  });
});

describe('Gmail tenant shaped like guna: blocked send leaves the connection untouched', () => {
  const snapshot = async () => ({
    integration: await prisma.integration.findUniqueOrThrow({ where: { id: gmailIntegrationId }, select: { status: true, lastError: true, updatedAt: true, lastTestedAt: true } }),
    tokens: await prisma.oAuthToken.findMany({ where: { integrationId: gmailIntegrationId }, orderBy: { id: 'asc' } }),
    accounts: await prisma.integrationAccount.findMany({ where: { integrationId: gmailIntegrationId }, orderBy: { id: 'asc' } }),
    logs: await prisma.integrationLog.count({ where: { integrationId: gmailIntegrationId } }),
  });

  it('no Google call, no token refresh, no status/token/account/log change, safe log line', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const before = await snapshot();
    const c = await conversation(G);
    const r = await reply(G, c.conv.id);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe(OUTBOUND_DISABLED_CODE);
    expect(state.gmailSendCalls).toBe(0);
    expect(state.refreshCalls).toBe(0);
    expect(state.googleFetches).toEqual([]);
    expect(await snapshot()).toEqual(before);

    const blockedLogs = warn.mock.calls.filter((call) => call[1] === 'outbound.send_blocked_non_production');
    expect(blockedLogs).toHaveLength(1);
    const fields = blockedLogs[0][0] as Record<string, unknown>;
    expect(Object.keys(fields).sort()).toEqual(['channel', 'organizationId', 'reason', 'workspaceId']);
    expect(fields).toMatchObject({ organizationId: G.orgId, reason: 'organization_not_allowlisted' });
    const logged = JSON.stringify(blockedLogs);
    for (const secret of [c.email, 'Here is our pricing.', 'Pricing', 'fake-access-token', `mailbox-${runId}`]) expect(logged).not.toContain(secret);
    warn.mockRestore();
  });

  it('incoming synchronization still works for the blocked tenant', async () => {
    await prisma.oAuthToken.updateMany({ where: { integrationId: gmailIntegrationId }, data: { expiresAt: new Date(Date.now() + 3600_000) } });
    state.gmailInbox = [
      {
        externalMessageId: `in-${runId}`,
        externalThreadId: `in-thread-${runId}`,
        fromEmail: `sender-${runId}@example.test`,
        fromName: 'Sender',
        toEmail: `mailbox-${runId}@example.test`,
        subject: 'Question',
        bodyText: 'Inbound body',
        receivedAt: new Date().toISOString(),
      },
    ];
    const integration = await prisma.integration.findUniqueOrThrow({
      where: { id: gmailIntegrationId },
      include: { oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 }, credentials: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    const sync = await runIntegrationSync(integration);
    expect(sync.ok).toBe(true);
    expect(sync.job.status).toBe('COMPLETED');
    expect(await prisma.message.count({ where: { organizationId: G.orgId, externalMessageId: `in-${runId}`, direction: 'INBOUND' } })).toBe(1);
    expect((await prisma.integration.findUniqueOrThrow({ where: { id: gmailIntegrationId } })).status).toBe('CONNECTED');
    expect(state.gmailSendCalls).toBe(0);
  });
});

describe('production behaviour is unchanged', () => {
  it('with NODE_ENV=production a non-allowlisted tenant sends normally', async () => {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    delete process.env.OUTBOUND_SEND_ALLOWLIST;
    try {
      const c = await conversation(B);
      expect((await reply(B, c.conv.id)).status).toBe(201);
      expect(sendsTo(c.email)).toBe(1);
    } finally {
      process.env.NODE_ENV = saved;
    }
  });
});
