import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import {
  enqueueDelivery,
  OUTBOX_LEASE_MS,
  outboxTestHooks,
  processDelivery,
  recoverExpiredLeases,
  runOutboxTick,
} from './modules/messaging/outbox.service.js';
import { processSingleEnrollmentStep, recoverStuckEnrollments } from './workers/scheduler.js';

/**
 * G10 outbound messaging reliability. The provider is an in-process fake (nothing leaves the
 * machine). Since G10.2 every send goes through the outbox, so every suite runs in both flag
 * states and needs the proposed migration: run it only against a disposable database that has it.
 */
const state = vi.hoisted(() => ({
  sends: [] as Array<{ to: string; body: string }>,
  mode: 'ok' as 'ok' | 'unknown' | 'refused' | 'throttled403' | 'denied403',
  delayMs: 150,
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
        sendMessage: async (_creds: unknown, msg: { to: string; bodyText: string }) => {
          state.duringSend?.();
          await new Promise((r) => setTimeout(r, state.delayMs));
          state.sendFinishedAt = Date.now();
          if (state.mode === 'refused') return { delivered: false, httpStatus: 429, retryable: true, rateLimited: true, error: 'rate limited' };
          if (state.mode === 'throttled403') return { delivered: false, httpStatus: 403, retryable: true, rateLimited: true, error: 'userRateLimitExceeded' };
          if (state.mode === 'denied403') return { delivered: false, httpStatus: 403, retryable: false, rateLimited: false, error: 'insufficientPermissions' };
          // Worst case for "unknown": the provider delivered it, then the response was lost.
          state.sends.push({ to: msg.to, body: msg.bodyText });
          if (state.mode === 'unknown') return { delivered: false, httpStatus: 504, retryable: false, outcomeUnknown: true, error: 'gateway timeout' };
          return { delivered: true, deliveryStatus: 'SENT', externalMessageId: `ext-${crypto.randomUUID()}`, httpStatus: 200 };
        },
      };
    },
  };
});

const OUTBOX = env.OUTBOUND_OUTBOX_ENABLED;
const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
type Tenant = { userId: string; orgId: string; wsId: string; h: Record<string, string>; apiKey: string };
let A: Tenant;
let B: Tenant;
let seq = 0;

async function register(label: string): Promise<Tenant> {
  const email = `g10-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: 'StrongPassword123!',
    fullName: `G10 ${label}`,
    organizationName: `G10 ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  allowOutbound(org.id);
  await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: 'ACTIVE', creditsRemaining: 500 } });
  await prisma.integration.create({
    data: {
      organizationId: org.id,
      workspaceId: org.workspaces[0].id,
      provider: 'SMARTLEAD',
      displayName: 'Fake sender',
      status: 'CONNECTED',
      encryptedWebhookSecret: encryptSecret('g10-webhook-secret', env.ENCRYPTION_KEY!),
      lastTestedAt: new Date(),
    },
  });
  const h = {
    Authorization: `Bearer ${res.body.data.accessToken}`,
    'X-Organization-Id': org.id,
    'X-Workspace-Id': org.workspaces[0].id,
  };
  const key = await request(app).post('/api/v1/api-keys').set(h).send({ name: `g10-${label}-${runId}`, scopes: ['inbox:reply', 'inbox:approve'] });
  expect(key.status).toBe(201);
  return { userId: res.body.data.user.id, orgId: org.id, wsId: org.workspaces[0].id, h, apiKey: key.body.data.plaintextKey };
}

async function conversation(t: Tenant) {
  const n = ++seq;
  const email = `g10-buyer-${n}-${runId}@example.test`;
  const contact = await prisma.contact.create({ data: { organizationId: t.orgId, workspaceId: t.wsId, firstName: 'Lee', email } });
  const conv = await prisma.conversation.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      contactId: contact.id,
      channel: 'email',
      subject: 'Pricing',
      externalThreadId: `g10-thread-${n}-${runId}`,
      status: 'OPEN',
      lastMessageAt: new Date(),
    },
  });
  return { conv, contact, email };
}

const sendsTo = (email: string) => state.sends.filter((s) => s.to === email).length;
const outboundRows = (conversationId: string) => prisma.message.count({ where: { conversationId, direction: 'OUTBOUND' } });
const reply = (t: Tenant, conversationId: string, body: Record<string, unknown>) =>
  request(app).post(`/api/v1/conversations/${conversationId}/messages`).set(t.h).send({ bodyText: 'Here is our pricing.', ...body });
const extReply = (t: Tenant, conversationId: string, key?: string, bodyText = 'Following up via API.') => {
  const r = request(app).post(`/api/external/v1/threads/${conversationId}/messages`).set('X-API-Key', t.apiKey);
  return (key ? r.set('Idempotency-Key', key) : r).send({ bodyText });
};
const close = (t: Tenant, conversationId: string, status = 'CLOSED') =>
  request(app).patch(`/api/v1/conversations/${conversationId}`).set(t.h).send({ status });
const later = () => new Date(Date.now() + OUTBOX_LEASE_MS + 60_000);
const intentFor = (t: Tenant, c: Awaited<ReturnType<typeof conversation>>, key = crypto.randomUUID()) => ({
  organizationId: t.orgId,
  workspaceId: t.wsId,
  idempotencyScope: t.wsId,
  idempotencyKey: `test:${key}`,
  source: 'MANUAL' as const,
  contactId: c.contact.id,
  conversationId: c.conv.id,
  senderUserId: t.userId,
  channel: 'email',
  recipientAddress: c.email,
  subject: 'Pricing',
  bodyText: 'Queued reply',
});

beforeAll(async () => {
  A = await register('a');
  B = await register('b');
});
beforeEach(() => {
  state.sends.length = 0;
  state.mode = 'ok';
  state.delayMs = 150;
  state.duringSend = null;
  state.sendFinishedAt = 0;
});
afterEach(() => {
  delete outboxTestHooks.afterClaim;
  delete outboxTestHooks.afterReserve;
  delete outboxTestHooks.afterDispatch;
  delete outboxTestHooks.beforeFinalize;
});
afterAll(async () => {
  for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
});

describe(`G2 manual inbox replies (outbox ${OUTBOX ? 'on' : 'off'})`, () => {
  it('sends once and records one SENT message', async () => {
    const c = await conversation(A);
    const r = await reply(A, c.conv.id, {});
    expect(r.status).toBe(201);
    expect(r.body.data.deliveryStatus).toBe('SENT');
    expect(sendsTo(c.email)).toBe(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
  });

  it('refuses an opted-out contact (409, nothing sent)', async () => {
    const c = await conversation(A);
    await prisma.contact.update({ where: { id: c.contact.id }, data: { optedOut: true } });
    const r = await reply(A, c.conv.id, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONTACT_OPTED_OUT');
    expect(sendsTo(c.email)).toBe(0);
  });

  it.each(['CLOSED', 'RESOLVED', 'ARCHIVED'])('refuses a %s conversation (409, nothing sent)', async (status) => {
    const c = await conversation(A);
    await prisma.conversation.update({ where: { id: c.conv.id }, data: { status: status as never } });
    const r = await reply(A, c.conv.id, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONVERSATION_CLOSED');
    expect(sendsTo(c.email)).toBe(0);
  });

  it("refuses another tenant's conversation (404, nothing sent)", async () => {
    const c = await conversation(A);
    const r = await reply(B, c.conv.id, {});
    expect(r.status).toBe(404);
    expect(sendsTo(c.email)).toBe(0);
  });

  it('the same idempotency key sent 5 times concurrently sends once', async () => {
    const c = await conversation(A);
    const key = `dup-${crypto.randomUUID()}`;
    const rs = await Promise.all(Array.from({ length: 5 }, () => reply(A, c.conv.id, { idempotencyKey: key })));
    const statuses = rs.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.every((s) => [200, 201, 202].includes(s))).toBe(true);
    expect(sendsTo(c.email)).toBe(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
  });

  it('a key reused for a different message is a conflict', async () => {
    const c = await conversation(A);
    const key = `reuse-${crypto.randomUUID()}`;
    expect((await reply(A, c.conv.id, { idempotencyKey: key })).status).toBe(201);
    const r = await reply(A, c.conv.id, { idempotencyKey: key, bodyText: 'Something else entirely' });
    expect(r.status).toBe(409);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('a close issued during the provider call commits at once; the reserved send completes and the conversation stays closed', async () => {
    const c = await conversation(A);
    let closedAt = 0;
    let closeStatus = 0;
    state.duringSend = () => {
      void close(A, c.conv.id).then((r) => {
        closeStatus = r.status;
        closedAt = Date.now();
      });
    };
    const r = await reply(A, c.conv.id, {});
    await vi.waitFor(() => expect(closeStatus).toBe(200), { timeout: 5000 });
    expect(r.status).toBe(201);
    // No lock is held during the provider call: the close did not wait for the send (G10.2).
    expect(closedAt).toBeLessThan(state.sendFinishedAt);
    // The send was decided before the close; recording it does not reopen the conversation.
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.conv.id } })).status).toBe('CLOSED');
    // A later send is refused.
    expect((await reply(A, c.conv.id, {})).status).toBe(409);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('an opt-out during the provider call commits at once; the reserved send completes; the next send is refused', async () => {
    const c = await conversation(A);
    let optedOutAt = 0;
    state.duringSend = () => {
      void prisma.contact.update({ where: { id: c.contact.id }, data: { optedOut: true } }).then(() => (optedOutAt = Date.now()));
    };
    expect((await reply(A, c.conv.id, {})).status).toBe(201);
    await vi.waitFor(() => expect(optedOutAt).toBeGreaterThan(0), { timeout: 5000 });
    expect(optedOutAt).toBeLessThan(state.sendFinishedAt);
    expect((await reply(A, c.conv.id, {})).status).toBe(409);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('a provider refusal (429) is reported retryable; a retry with the same key sends once', async () => {
    const c = await conversation(A);
    const key = `retry-${crypto.randomUUID()}`;
    state.mode = 'refused';
    const first = await reply(A, c.conv.id, { idempotencyKey: key });
    expect(first.status).toBe(429);
    expect(first.body.error.details?.retryable ?? first.body.error.retryable).toBeTruthy();
    state.mode = 'ok';
    const second = await reply(A, c.conv.id, { idempotencyKey: key });
    expect(second.status).toBe(201);
    expect(sendsTo(c.email)).toBe(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
  });

  it('an unknown provider outcome is never resent by a retry with the same key', async () => {
    const c = await conversation(A);
    const key = `unknown-${crypto.randomUUID()}`;
    state.mode = 'unknown';
    const first = await reply(A, c.conv.id, { idempotencyKey: key });
    expect(first.status).toBe(202);
    expect(first.body.delivery.outcome).toBe('UNKNOWN');
    state.mode = 'ok';
    const second = await reply(A, c.conv.id, { idempotencyKey: key });
    expect([200, 202]).toContain(second.status);
    expect(sendsTo(c.email)).toBe(1);
  });
});

describe(`G3 external API thread messages (outbox ${OUTBOX ? 'on' : 'off'})`, () => {
  it('a duplicate request with the same Idempotency-Key sends once', async () => {
    const c = await conversation(A);
    const key = `ext-${crypto.randomUUID()}`;
    const first = await extReply(A, c.conv.id, key);
    const second = await extReply(A, c.conv.id, key);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ delivered: true, outcome: 'SENT' });
    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({ delivered: true, outcome: 'ALREADY_SENT' });
    expect(second.body.data.message.id).toBe(first.body.data.message.id);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('concurrent duplicates with the same key send once', async () => {
    const c = await conversation(A);
    const key = `ext-c-${crypto.randomUUID()}`;
    const rs = await Promise.all(Array.from({ length: 4 }, () => extReply(A, c.conv.id, key)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('refuses closed conversations and opted-out contacts', async () => {
    const closed = await conversation(A);
    await close(A, closed.conv.id);
    const r1 = await extReply(A, closed.conv.id);
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('CONVERSATION_CLOSED');

    const optedOut = await conversation(A);
    await prisma.contact.update({ where: { id: optedOut.contact.id }, data: { optedOut: true } });
    const r2 = await extReply(A, optedOut.conv.id);
    expect(r2.status).toBe(409);
    expect(r2.body.error.code).toBe('CONTACT_OPTED_OUT');
    expect(sendsTo(closed.email) + sendsTo(optedOut.email)).toBe(0);
  });

  it("refuses another tenant's conversation", async () => {
    const c = await conversation(A);
    expect((await extReply(B, c.conv.id)).status).toBe(404);
    expect(sendsTo(c.email)).toBe(0);
  });

  it('a provider failure is explicit: 429 with retryable, or 202 UNKNOWN', async () => {
    const c = await conversation(A);
    state.mode = 'refused';
    const refused = await extReply(A, c.conv.id, `ext-r-${crypto.randomUUID()}`);
    expect(refused.status).toBe(429);
    state.mode = 'unknown';
    const unknown = await extReply(A, c.conv.id, `ext-u-${crypto.randomUUID()}`);
    expect(unknown.status).toBe(202);
    expect(unknown.body.data).toMatchObject({ delivered: false, outcome: 'UNKNOWN' });
  });
});

async function sequenceFor(t: Tenant, c: Awaited<ReturnType<typeof conversation>>, opts: { respectOptOut?: boolean } = {}) {
  const sequence = await prisma.workflowSequence.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      name: `G10 seq ${++seq}`,
      status: 'ACTIVE',
      stopOnReply: false,
      stopOnMeeting: false,
      respectOptOut: opts.respectOptOut ?? true,
      steps: {
        create: [
          { stepOrder: 0, delayDays: 0, subject: 'Step 1', bodyTemplate: 'Hi {{firstName}}, step one.' },
          { stepOrder: 1, delayDays: 2, subject: 'Step 2', bodyTemplate: 'Hi {{firstName}}, step two.' },
        ],
      },
    },
  });
  return prisma.workflowEnrollment.create({
    data: {
      organizationId: t.orgId,
      workspaceId: t.wsId,
      sequenceId: sequence.id,
      contactId: c.contact.id,
      status: 'ACTIVE',
      nextRunAt: new Date(Date.now() - 1000),
    },
  });
}
const enrollment = (id: string) => prisma.workflowEnrollment.findUniqueOrThrow({ where: { id } });

describe(`G4 sequence steps (outbox ${OUTBOX ? 'on' : 'off'})`, () => {
  it('a step sends once and advances; two workers racing on it send once', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    const outcomes = await Promise.all([0, 1, 2].map(() => processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })));
    expect(outcomes.filter((o) => o === 'processed')).toHaveLength(1);
    expect(sendsTo(c.email)).toBe(1);
    expect((await enrollment(enr.id)).currentStep).toBe(1);
  });

  it('opt-out is enforced even when the sequence has respectOptOut=false', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c, { respectOptOut: false });
    await prisma.contact.update({ where: { id: c.contact.id }, data: { optedOut: true } });
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('stopped');
    expect((await enrollment(enr.id)).status).toBe('STOPPED_OPT_OUT');
    expect(sendsTo(c.email)).toBe(0);
  });

  it("policy: a closed or archived latest conversation stops the sequence", async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    await prisma.conversation.update({ where: { id: c.conv.id }, data: { status: 'ARCHIVED' } });
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('stopped');
    expect((await enrollment(enr.id)).status).toBe('STOPPED_CONVERSATION_CLOSED');
    expect(sendsTo(c.email)).toBe(0);
  });

  it('a paused enrollment is not sent', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    await prisma.workflowEnrollment.update({ where: { id: enr.id }, data: { status: 'PAUSED' } });
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('skipped');
    expect(sendsTo(c.email)).toBe(0);
  });

  it('an unknown provider outcome holds the enrollment instead of retrying', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    state.mode = 'unknown';
    await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true });
    expect((await enrollment(enr.id)).status).toBe('DELIVERY_UNKNOWN');
    state.mode = 'ok';
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('skipped');
    expect(sendsTo(c.email)).toBe(1);
  });

  it('a step whose outbox worker died after claiming it is re-run safely', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    // State a crashed worker leaves: claimed (nextRunAt null, marker), lease long expired.
    const claimedAt = new Date(Date.now() - OUTBOX_LEASE_MS - 60_000).toISOString();
    await prisma.workflowEnrollment.update({ where: { id: enr.id }, data: { nextRunAt: null, stopReason: `[dispatching via outbox since ${claimedAt}]` } });
    expect(await recoverStuckEnrollments()).toBeGreaterThanOrEqual(1);
    // The step's key makes re-running safe: no delivery exists, so it sends once and advances.
    expect((await enrollment(enr.id)).nextRunAt).not.toBeNull();
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('processed');
    expect(sendsTo(c.email)).toBe(1);
  });

  it('a step claimed by pre-outbox code is held for a person, never resent (any flag state)', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    const claimedAt = new Date(Date.now() - OUTBOX_LEASE_MS - 60_000).toISOString();
    await prisma.workflowEnrollment.update({ where: { id: enr.id }, data: { nextRunAt: null, stopReason: `[dispatching since ${claimedAt}]` } });
    expect(await recoverStuckEnrollments()).toBeGreaterThanOrEqual(1);
    expect((await enrollment(enr.id)).status).toBe('DELIVERY_UNKNOWN');
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('skipped');
    expect(sendsTo(c.email)).toBe(0);
  });
});

describe(`G1 outbox: claims, crashes and recovery (flag ${OUTBOX ? 'on' : 'off'})`, () => {
  it('two workers claiming the same delivery: one sends', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    const results = await Promise.all(Array.from({ length: 5 }, () => processDelivery(delivery.id)));
    expect(results.filter((r) => r.outcome === 'SENT')).toHaveLength(1);
    expect(results.filter((r) => r.outcome !== 'SENT').every((r) => ['IN_PROGRESS', 'ALREADY_SENT'].includes(r.outcome))).toBe(true);
    expect(sendsTo(c.email)).toBe(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
  });

  it('the same key enqueued concurrently yields one delivery row', async () => {
    const c = await conversation(A);
    const intent = intentFor(A, c);
    const rows = await Promise.all(Array.from({ length: 6 }, () => enqueueDelivery(intent)));
    expect(new Set(rows.map((r) => r.delivery.id)).size).toBe(1);
    expect(rows.filter((r) => r.created)).toHaveLength(1);
  });

  it('keys are tenant-scoped: the same key in two tenants is two deliveries', async () => {
    const a = await conversation(A);
    const b = await conversation(B);
    const key = crypto.randomUUID();
    const da = await enqueueDelivery(intentFor(A, a, key));
    const db = await enqueueDelivery(intentFor(B, b, key));
    expect(da.delivery.id).not.toBe(db.delivery.id);
  });

  it('crash right before sending: recovery requeues it and it is sent exactly once', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    outboxTestHooks.afterClaim = () => {
      throw new Error('worker killed after claim');
    };
    await expect(processDelivery(delivery.id)).rejects.toThrow('worker killed');
    delete outboxTestHooks.afterClaim;
    expect((await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).state).toBe('PROCESSING');

    await recoverExpiredLeases(later());
    const requeued = await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(requeued.state).toBe('PENDING');
    await prisma.outboundDelivery.update({ where: { id: delivery.id }, data: { updatedAt: new Date(Date.now() - 60_000) } });
    await runOutboxTick(new Date());
    expect((await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).state).toBe('SENT');
    expect(sendsTo(c.email)).toBe(1);
  });

  it('crash right after the provider accepted (before evidence): UNKNOWN, never resent', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    outboxTestHooks.afterDispatch = () => {
      throw new Error('worker killed after send');
    };
    await expect(processDelivery(delivery.id)).rejects.toThrow('worker killed');
    delete outboxTestHooks.afterDispatch;

    await recoverExpiredLeases(later());
    await runOutboxTick(later());
    const d = await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(d.state).toBe('UNKNOWN');
    expect(await processDelivery(delivery.id)).toMatchObject({ outcome: 'UNKNOWN' });
    expect((await enqueueDelivery(intentFor(A, c, delivery.idempotencyKey.slice(5)))).delivery.state).toBe('UNKNOWN');
    expect(sendsTo(c.email)).toBe(1);
  });

  it('provider accepted, then the DB write failed: recovery completes it as SENT with one message', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    outboxTestHooks.beforeFinalize = () => {
      throw new Error('database write failed');
    };
    await expect(processDelivery(delivery.id)).rejects.toThrow('database write failed');
    delete outboxTestHooks.beforeFinalize;
    const mid = await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(mid.state).toBe('PROCESSING');
    expect(mid.providerAcceptedAt).not.toBeNull();
    expect(mid.providerMessageId).toMatch(/^ext-/);
    expect(await outboundRows(c.conv.id)).toBe(0);

    // A client retry meanwhile does not send again.
    expect((await processDelivery(delivery.id)).outcome).toBe('IN_PROGRESS');

    expect((await recoverExpiredLeases(later())).sent).toBeGreaterThanOrEqual(1);
    const done = await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(done.state).toBe('SENT');
    expect(await outboundRows(c.conv.id)).toBe(1);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('contact unsubscribes while the message is queued: blocked at dispatch', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    await prisma.contact.update({ where: { id: c.contact.id }, data: { optedOut: true } });
    expect(await processDelivery(delivery.id)).toMatchObject({ outcome: 'BLOCKED', blocked: 'BLOCKED_OPTED_OUT' });
    expect(sendsTo(c.email)).toBe(0);
  });

  it('conversation closes while the message is queued: blocked at dispatch', async () => {
    const c = await conversation(A);
    const { delivery } = await enqueueDelivery(intentFor(A, c));
    expect((await close(A, c.conv.id)).status).toBe(200);
    expect(await processDelivery(delivery.id)).toMatchObject({ outcome: 'BLOCKED', blocked: 'BLOCKED_CLOSED' });
    expect(sendsTo(c.email)).toBe(0);
  });

  it('sequence: crash after send, recovery, reconciliation, then the sequence continues without a resend', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    outboxTestHooks.afterDispatch = () => {
      throw new Error('worker killed after send');
    };
    await expect(processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).rejects.toThrow('worker killed');
    delete outboxTestHooks.afterDispatch;
    expect(sendsTo(c.email)).toBe(1);

    await recoverExpiredLeases(later());
    // Age the step's claim marker past the lease, as time would.
    const claimed = await enrollment(enr.id);
    const aged = new Date(Date.now() - OUTBOX_LEASE_MS - 60_000).toISOString();
    await prisma.workflowEnrollment.update({
      where: { id: enr.id },
      data: { stopReason: claimed.stopReason!.replace(/^\[dispatching via outbox since [^\]]*\]/, `[dispatching via outbox since ${aged}]`) },
    });
    expect(await recoverStuckEnrollments()).toBeGreaterThanOrEqual(1);
    await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true });
    expect((await enrollment(enr.id)).status).toBe('DELIVERY_UNKNOWN');
    expect(sendsTo(c.email)).toBe(1);

    const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { enrollmentId: enr.id } });
    const rec = await request(app)
      .post(`/api/v1/outbound-deliveries/${d.id}/reconcile`)
      .set(A.h)
      .send({ outcome: 'SENT', providerMessageId: 'sent-folder-123', evidence: 'Found in the Sent folder at 10:02' });
    expect(rec.status).toBe(200);
    expect(rec.body.data).toMatchObject({ state: 'SENT', providerMessageId: 'sent-folder-123' });

    const resumed = await enrollment(enr.id);
    expect(resumed.status).toBe('ACTIVE');
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('processed');
    expect((await enrollment(enr.id)).currentStep).toBe(1);
    expect(sendsTo(c.email)).toBe(1);
  });

  it('sequence: paused between claim and send is not sent', async () => {
    const c = await conversation(A);
    const enr = await sequenceFor(A, c);
    outboxTestHooks.afterClaim = async () => {
      await prisma.workflowEnrollment.update({ where: { id: enr.id }, data: { status: 'PAUSED' } });
    };
    expect(await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true })).toBe('stopped');
    expect((await enrollment(enr.id)).status).toBe('PAUSED');
    expect(sendsTo(c.email)).toBe(0);
  });
});

describe(`unknown-outcome reconciliation (flag ${OUTBOX ? 'on' : 'off'})`, () => {
  async function approvalIn(c: Awaited<ReturnType<typeof conversation>>) {
    return prisma.approvalRequest.create({
      data: { organizationId: A.orgId, workspaceId: A.wsId, conversationId: c.conv.id, proposedReply: 'Here is our pricing.', status: 'PENDING' },
    });
  }
  const approve = (id: string) => request(app).post(`/api/v1/ai/approvals/${id}/approve`).set(A.h).send({});
  const reconcile = (id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/outbound-deliveries/${id}/reconcile`).set(A.h).send(body);

  it('approval with an unknown outcome stays claimed: approving again cannot send a second copy', async () => {
    const c = await conversation(A);
    const approval = await approvalIn(c);
    state.mode = 'unknown';
    const first = await approve(approval.id);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ delivered: false, outcomeUnknown: true });
    state.mode = 'ok';
    expect((await approve(approval.id)).status).toBe(404);
    expect(await request(app).post(`/api/external/v1/replies/${approval.id}/approve`).set('X-API-Key', A.apiKey).send({})).toHaveProperty('status', 404);
    expect(sendsTo(c.email)).toBe(1);

    const list = await request(app).get('/api/v1/outbound-deliveries?state=UNKNOWN').set(A.h);
    const d = list.body.data.find((x: { approvalRequestId: string }) => x.approvalRequestId === approval.id);
    expect(d).toBeTruthy();

    // Reconciled as sent: the approval completes, with its decision, and nothing is resent.
    const rec = await reconcile(d.id, { outcome: 'SENT', evidence: 'Visible in the Sent folder' });
    expect(rec.status).toBe(200);
    const a = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id }, include: { decisions: true } });
    expect(a.status).toBe('APPROVED');
    expect(a.decisions).toHaveLength(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
    expect((await prisma.message.findFirstOrThrow({ where: { conversationId: c.conv.id, direction: 'OUTBOUND' } })).deliveryStatus).toBe('SENT');
    expect(sendsTo(c.email)).toBe(1);
  });

  it('reconciled as not sent: the approval returns to PENDING and the next approval sends once', async () => {
    const c = await conversation(A);
    const approval = await approvalIn(c);
    state.mode = 'unknown';
    await approve(approval.id);
    state.sends.length = 0; // in this scenario the provider did not deliver it
    state.mode = 'ok';
    const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { approvalRequestId: approval.id } });
    const rec = await reconcile(d.id, { outcome: 'NOT_SENT', evidence: 'Not in the Sent folder after 1 hour' });
    expect(rec.status).toBe(200);
    expect(rec.body.data).toMatchObject({ state: 'FAILED', failureCode: 'RECONCILED_NOT_SENT' });
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe('PENDING');

    const again = await approve(approval.id);
    expect(again.body.data).toMatchObject({ delivered: true });
    expect(sendsTo(c.email)).toBe(1);
    expect(await outboundRows(c.conv.id)).toBe(1);
  });

  it('only UNKNOWN deliveries can be reconciled, and only by their own tenant', async () => {
    const c = await conversation(A);
    const r = await reply(A, c.conv.id, {});
    const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { conversationId: c.conv.id } });
    expect(r.status).toBe(201);
    expect((await reconcile(d.id, { outcome: 'SENT', evidence: 'n/a here' })).status).toBe(409);
    const cross = await request(app)
      .post(`/api/v1/outbound-deliveries/${d.id}/reconcile`)
      .set(B.h)
      .send({ outcome: 'NOT_SENT', evidence: 'cross-tenant attempt' });
    expect(cross.status).toBe(404);
  });
});

describe(`G10.2 remediation (flag ${OUTBOX ? 'on' : 'off'})`, () => {
  const setFlag = (v: boolean) => ((env as { OUTBOUND_OUTBOX_ENABLED: boolean }).OUTBOUND_OUTBOX_ENABLED = v);
  afterEach(() => setFlag(OUTBOX));
  const reconcile = (id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/outbound-deliveries/${id}/reconcile`).set(A.h).send(body);
  const approvalIn = (c: Awaited<ReturnType<typeof conversation>>) =>
    prisma.approvalRequest.create({
      data: { organizationId: A.orgId, workspaceId: A.wsId, conversationId: c.conv.id, proposedReply: 'Here is our pricing.', status: 'PENDING' },
    });
  const approve = (id: string) => request(app).post(`/api/v1/ai/approvals/${id}/approve`).set(A.h).send({});
  const row = (id: string) => prisma.outboundDelivery.findUniqueOrThrow({ where: { id } });

  describe('workspace-scoped idempotency', () => {
    it('the same key in two workspaces of one organization is two independent sends; org-level callers have their own scope', async () => {
      const ws2 = await prisma.workspace.create({ data: { organizationId: A.orgId, name: 'Second', slug: `second-${runId}-${++seq}` } });
      await prisma.integration.create({
        data: {
          organizationId: A.orgId, workspaceId: ws2.id, provider: 'SMARTLEAD', displayName: 'Fake sender 2', status: 'CONNECTED',
          encryptedWebhookSecret: encryptSecret('g10-webhook-secret', env.ENCRYPTION_KEY!), lastTestedAt: new Date(),
        },
      });
      const c1 = await conversation(A);
      const contact2 = await prisma.contact.create({ data: { organizationId: A.orgId, workspaceId: ws2.id, firstName: 'Kim', email: `g102-ws2-${runId}@example.test` } });
      const conv2 = await prisma.conversation.create({
        data: { organizationId: A.orgId, workspaceId: ws2.id, contactId: contact2.id, channel: 'email', subject: 'Pricing', status: 'OPEN', lastMessageAt: new Date() },
      });
      const key = `shared-${crypto.randomUUID()}`;
      const ws2Headers = { ...A.h, 'X-Workspace-Id': ws2.id };
      const orgHeaders = { Authorization: A.h.Authorization, 'X-Organization-Id': A.orgId };
      const send = (h: Record<string, string>, convId: string, bodyText = 'Same text') =>
        request(app).post(`/api/v1/conversations/${convId}/messages`).set(h).send({ bodyText, idempotencyKey: key });

      expect((await send(A.h, c1.conv.id)).status).toBe(201);
      expect((await send(ws2Headers, conv2.id)).status).toBe(201);
      expect(sendsTo(c1.email)).toBe(1);
      expect(sendsTo(contact2.email!)).toBe(1);
      // Same scope, same key, different payload: conflict, nothing sent.
      expect((await send(A.h, c1.conv.id, 'Different text')).status).toBe(409);
      // Organization-level caller: its own scope ('org'), deduplicated within it.
      expect((await send(orgHeaders, c1.conv.id)).status).toBe(201);
      expect([200, 201]).toContain((await send(orgHeaders, c1.conv.id)).status);
      expect(sendsTo(c1.email)).toBe(2);
      const scopes = await prisma.outboundDelivery.findMany({ where: { organizationId: A.orgId, idempotencyKey: `manual:${key}` }, select: { idempotencyScope: true } });
      expect(scopes.map((s) => s.idempotencyScope).sort()).toEqual([A.wsId, ws2.id, 'org'].sort());
    });

    it('two concurrent requests with one key and different payloads: one sends, the other is a conflict', async () => {
      const c = await conversation(A);
      const key = crypto.randomUUID();
      const rs = await Promise.all([
        reply(A, c.conv.id, { idempotencyKey: key, bodyText: 'Version one' }),
        reply(A, c.conv.id, { idempotencyKey: key, bodyText: 'Version two' }),
      ]);
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(sendsTo(c.email)).toBe(1);
    });
  });

  describe('leases and fencing', () => {
    it('a stale worker stalled after its claim cannot dispatch once a newer worker owns the delivery', async () => {
      const c = await conversation(A);
      const { delivery } = await enqueueDelivery(intentFor(A, c));
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let first = true;
      outboxTestHooks.afterClaim = async () => {
        if (first) {
          first = false;
          await gate;
        }
      };
      const stale = processDelivery(delivery.id, 'worker-A');
      await vi.waitFor(async () => expect((await row(delivery.id)).leaseOwner).toBe('worker-A'));
      expect((await recoverExpiredLeases(later())).requeued).toBe(1);
      expect((await processDelivery(delivery.id, 'worker-B')).outcome).toBe('SENT');
      release();
      expect((await stale).outcome).toBe('ALREADY_SENT');
      expect(sendsTo(c.email)).toBe(1);
      expect((await row(delivery.id)).attempts).toBe(2);
    });

    it("a worker that lost its lease mid-call: its provider acceptance still completes the row; its 'unknown' never overwrites recovery", async () => {
      const c = await conversation(A);
      const { delivery } = await enqueueDelivery(intentFor(A, c));
      outboxTestHooks.afterDispatch = async () => {
        // Recovery covers the whole database, so deliveries of other test files may count too
        expect((await recoverExpiredLeases(later())).unknown).toBeGreaterThanOrEqual(1);
      };
      expect((await processDelivery(delivery.id, 'slow')).outcome).toBe('SENT');
      expect((await row(delivery.id)).state).toBe('SENT');
      expect(await outboundRows(c.conv.id)).toBe(1);

      const c2 = await conversation(A);
      const second = await enqueueDelivery(intentFor(A, c2));
      state.mode = 'refused';
      outboxTestHooks.afterDispatch = async () => {
        await recoverExpiredLeases(later());
      };
      await processDelivery(second.delivery.id, 'slow-2');
      const after = await row(second.delivery.id);
      expect(after.state).toBe('UNKNOWN');
      expect(after.lastError).toContain('Worker stopped after dispatch started');
    });

    it('recovery skips a row locked by a live transaction and keeps going; one failing row does not stop the others', async () => {
      const busy = await conversation(A);
      const busyRow = await enqueueDelivery(intentFor(A, busy));
      const broken = await conversation(A);
      const brokenRow = await enqueueDelivery({ ...intentFor(A, broken), approvalRequestId: crypto.randomUUID() });
      const fine = await conversation(A);
      const fineRow = await enqueueDelivery(intentFor(A, fine));
      const past = new Date(Date.now() - 1000);
      for (const id of [busyRow.delivery.id, fineRow.delivery.id]) {
        await prisma.outboundDelivery.update({ where: { id }, data: { state: 'PROCESSING', leaseOwner: 'dead', leaseExpiresAt: past, dispatchStartedAt: past } });
      }
      // Evidence + an approval id that does not exist: finalizing it fails every time.
      await prisma.outboundDelivery.update({
        where: { id: brokenRow.delivery.id },
        data: { state: 'PROCESSING', leaseOwner: 'dead', leaseExpiresAt: past, dispatchStartedAt: past, providerAcceptedAt: past },
      });
      let holding!: () => void;
      const held = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "OutboundDelivery" WHERE id = ${busyRow.delivery.id}::uuid FOR UPDATE`;
        await new Promise<void>((r) => (holding = r));
      }, { timeout: 20_000 });
      await vi.waitFor(() => expect(holding).toBeTypeOf('function'));
      const t0 = Date.now();
      const counts = await recoverExpiredLeases(later());
      const took = Date.now() - t0;
      holding();
      await held;
      expect(took).toBeLessThan(3000);
      expect(counts).toMatchObject({ skipped: 1, failed: 1 });
      expect(counts.unknown).toBeGreaterThanOrEqual(1);
      expect((await row(fineRow.delivery.id)).state).toBe('UNKNOWN');
      expect((await row(busyRow.delivery.id)).state).toBe('PROCESSING');
      await prisma.outboundDelivery.update({ where: { id: brokenRow.delivery.id }, data: { state: 'FAILED', approvalRequestId: null } });
    });
  });

  describe('dispatch boundary: the reserve alone does not authorize the provider call', () => {
    it.each([
      ['close', (c: Awaited<ReturnType<typeof conversation>>) => prisma.conversation.update({ where: { id: c.conv.id }, data: { status: 'CLOSED' } }), 'BLOCKED_CLOSED'],
      ['opt-out', (c: Awaited<ReturnType<typeof conversation>>) => prisma.contact.update({ where: { id: c.contact.id }, data: { optedOut: true } }), 'BLOCKED_OPTED_OUT'],
      ['takeover', (c: Awaited<ReturnType<typeof conversation>>) => prisma.conversation.update({ where: { id: c.conv.id }, data: { assignedToId: A.userId } }), 'BLOCKED_HUMAN_TAKEOVER'],
    ] as const)('a %s committed after the reserve but before dispatch cancels the send', async (_label, change, code) => {
      const c = await conversation(A);
      const { delivery } = await enqueueDelivery({ ...intentFor(A, c), source: 'AI_AUTONOMOUS' });
      outboxTestHooks.afterReserve = async () => {
        await change(c);
      };
      const r = await processDelivery(delivery.id);
      expect(r).toMatchObject({ outcome: 'BLOCKED', blocked: code });
      expect(sendsTo(c.email)).toBe(0);
      const after = await row(delivery.id);
      expect(after).toMatchObject({ state: 'FAILED', failureCode: code });
      expect(after.dispatchStartedAt).not.toBeNull();
      expect(await outboundRows(c.conv.id)).toBe(0);
    });

    it('a manual reply cancelled at the dispatch check is a 409 and nothing is sent', async () => {
      const c = await conversation(A);
      outboxTestHooks.afterReserve = async () => {
        await prisma.conversation.update({ where: { id: c.conv.id }, data: { status: 'CLOSED' } });
      };
      expect((await reply(A, c.conv.id, {})).status).toBe(409);
      expect(sendsTo(c.email)).toBe(0);
    });

    it('a close during the provider call keeps the real provider outcome (SENT) and the conversation CLOSED', async () => {
      const c = await conversation(A);
      let closing: Promise<unknown> | null = null;
      state.duringSend = () => {
        closing ??= prisma.conversation.update({ where: { id: c.conv.id }, data: { status: 'CLOSED' } });
      };
      expect((await reply(A, c.conv.id, {})).status).toBe(201);
      await closing;
      expect(sendsTo(c.email)).toBe(1);
      expect((await prisma.message.findFirstOrThrow({ where: { conversationId: c.conv.id, direction: 'OUTBOUND' } })).deliveryStatus).toBe('SENT');
      expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.conv.id } })).status).toBe('CLOSED');
    });
  });

  describe('provider 403 handling', () => {
    it('a rate-limited 403 leaves the mailbox connected; a permission 403 marks it ERROR', async () => {
      const integration = () => prisma.integration.findFirstOrThrow({ where: { organizationId: B.orgId, provider: 'SMARTLEAD' } });
      const c = await conversation(B);
      state.mode = 'throttled403';
      const throttled = await reply(B, c.conv.id, {});
      expect(throttled.status).toBe(429);
      expect((await integration()).status).toBe('CONNECTED');
      state.mode = 'denied403';
      expect((await reply(B, c.conv.id, {})).status).toBe(502);
      expect((await integration()).status).toBe('ERROR');
      await prisma.integration.updateMany({ where: { organizationId: B.orgId }, data: { status: 'CONNECTED', lastError: null } });
    });
  });

  describe('reconciliation', () => {
    it('is idempotent, audited once per decision, and refuses NOT_SENT when the provider recorded acceptance', async () => {
      const c = await conversation(A);
      state.mode = 'unknown';
      expect((await reply(A, c.conv.id, {})).status).toBe(202);
      const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { conversationId: c.conv.id } });
      const first = await reconcile(d.id, { outcome: 'SENT', evidence: 'Seen in Sent at 10:02', providerMessageId: 'abc' });
      const again = await reconcile(d.id, { outcome: 'SENT', evidence: 'Seen in Sent at 10:02', providerMessageId: 'abc' });
      const flip = await reconcile(d.id, { outcome: 'NOT_SENT', evidence: 'changed my mind' });
      expect([first.status, again.status, flip.status]).toEqual([200, 200, 409]);
      expect([first.body.replayed, again.body.replayed]).toEqual([false, true]);
      const audit = await prisma.auditLog.findMany({ where: { resourceId: d.id, action: 'OUTBOUND_DELIVERY_RECONCILED' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ organizationId: A.orgId, userId: A.userId, resource: 'OutboundDelivery' });
      expect(audit[0].details).toMatchObject({ workspaceId: A.wsId, previousState: 'UNKNOWN', newState: 'SENT', outcome: 'SENT', evidence: 'Seen in Sent at 10:02', providerMessageId: 'abc' });

      const c2 = await conversation(A);
      await reply(A, c2.conv.id, {});
      const d2 = await prisma.outboundDelivery.findFirstOrThrow({ where: { conversationId: c2.conv.id } });
      await prisma.outboundDelivery.update({ where: { id: d2.id }, data: { providerAcceptedAt: new Date(), providerMessageId: 'late' } });
      const refused = await reconcile(d2.id, { outcome: 'NOT_SENT', evidence: 'not visible yet' });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('DELIVERY_HAS_PROVIDER_EVIDENCE');
      expect(await prisma.auditLog.count({ where: { resourceId: d2.id } })).toBe(0);
    });

    it('sequence NOT_SENT stops the enrollment unless resend is chosen explicitly', async () => {
      const run = async (resend: boolean) => {
        const c = await conversation(A);
        const enr = await sequenceFor(A, c);
        state.mode = 'unknown';
        await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true });
        state.mode = 'ok';
        state.sends.length = 0; // the provider did not deliver it in this scenario
        const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { enrollmentId: enr.id } });
        expect((await reconcile(d.id, { outcome: 'NOT_SENT', evidence: 'Not in Sent', resend })).status).toBe(200);
        await processSingleEnrollmentStep(enr.id, { ignoreBusinessHours: true });
        return { status: (await enrollment(enr.id)).status, sends: sendsTo(c.email) };
      };
      expect(await run(false)).toEqual({ status: 'STOPPED_DELIVERY_NOT_SENT', sends: 0 });
      expect(await run(true)).toEqual({ status: 'ACTIVE', sends: 1 });
    });
  });

  describe('feature-flag transitions share one durable boundary', () => {
    it('the same key across a flag switch sends once, in both directions', async () => {
      for (const [from, to] of [[false, true], [true, false]] as const) {
        const c = await conversation(A);
        const key = crypto.randomUUID();
        setFlag(from);
        expect((await reply(A, c.conv.id, { idempotencyKey: key })).status).toBe(201);
        setFlag(to);
        expect((await reply(A, c.conv.id, { idempotencyKey: key })).status).toBe(200);
        expect(sendsTo(c.email)).toBe(1);
      }
    });

    it('an UNKNOWN delivery stays held after the flag is switched off: no resend, and it can still be reconciled', async () => {
      const c = await conversation(A);
      const key = crypto.randomUUID();
      setFlag(true);
      state.mode = 'unknown';
      expect((await reply(A, c.conv.id, { idempotencyKey: key })).status).toBe(202);
      const msg = await prisma.message.findFirstOrThrow({ where: { conversationId: c.conv.id, direction: 'OUTBOUND' } });
      expect(msg.deliveryStatus).toBe('UNKNOWN');
      setFlag(false);
      state.mode = 'ok';
      expect((await reply(A, c.conv.id, { idempotencyKey: key })).status).toBe(202);
      expect(sendsTo(c.email)).toBe(1);
      const d = await prisma.outboundDelivery.findFirstOrThrow({ where: { conversationId: c.conv.id } });
      expect((await reconcile(d.id, { outcome: 'SENT', evidence: 'In the Sent folder' })).status).toBe(200);
      expect(sendsTo(c.email)).toBe(1);
    });

    it('with the flag off an unknown outcome is stored as FAILED + PROVIDER_OUTCOME_UNKNOWN on the message, still UNKNOWN on the delivery', async () => {
      setFlag(false);
      const c = await conversation(A);
      state.mode = 'unknown';
      expect((await reply(A, c.conv.id, {})).status).toBe(202);
      const msg = await prisma.message.findFirstOrThrow({ where: { conversationId: c.conv.id, direction: 'OUTBOUND' } });
      expect(msg.deliveryStatus).toBe('FAILED');
      expect(msg.metadata).toMatchObject({ failureCode: 'PROVIDER_OUTCOME_UNKNOWN' });
      expect((await prisma.outboundDelivery.findFirstOrThrow({ where: { conversationId: c.conv.id } })).state).toBe('UNKNOWN');
    });

    it('an approval with an unknown outcome stays protected across a flag switch', async () => {
      const c = await conversation(A);
      const approval = await approvalIn(c);
      setFlag(true);
      state.mode = 'unknown';
      expect((await approve(approval.id)).body.data).toMatchObject({ outcomeUnknown: true });
      setFlag(false);
      state.mode = 'ok';
      expect((await approve(approval.id)).status).toBe(404);
      expect(sendsTo(c.email)).toBe(1);
      expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe('APPROVED');
    });

    it('a worker restarted with the flag off still recovers in-flight deliveries (never resent)', async () => {
      const c = await conversation(A);
      const { delivery } = await enqueueDelivery(intentFor(A, c));
      setFlag(true);
      outboxTestHooks.afterDispatch = () => {
        throw new Error('process killed after the provider call');
      };
      await expect(processDelivery(delivery.id)).rejects.toThrow('process killed');
      delete outboxTestHooks.afterDispatch;
      setFlag(false);
      const r = await runOutboxTick(later());
      expect(r.unknown).toBeGreaterThanOrEqual(1);
      expect((await row(delivery.id)).state).toBe('UNKNOWN');
      expect(sendsTo(c.email)).toBe(1);
    });

    it('an approval whose request died before dispatch is released, and the sweeper never sends a released approval', async () => {
      const c = await conversation(A);
      const approval = await approvalIn(c);
      outboxTestHooks.afterClaim = () => {
        throw new Error('request died after claim');
      };
      expect((await approve(approval.id)).status).toBe(500);
      delete outboxTestHooks.afterClaim;
      expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe('PENDING');
      await runOutboxTick(later());
      await runOutboxTick(later());
      expect(sendsTo(c.email)).toBe(0);
      expect((await approve(approval.id)).body.data).toMatchObject({ delivered: true });
      expect(sendsTo(c.email)).toBe(1);
    });
  });
});
