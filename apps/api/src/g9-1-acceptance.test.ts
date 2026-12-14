import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { DEFAULT_WEBSITE_HOME_PAGE } from '@neqtra/types';
import { createApp } from './app.js';
import { applyLedgeredCreditChange } from './lib/credit-ledger.js';
import { subscriptionBillingOmit } from './modules/admin/admin-access.js';
import { recordAIUsage, releaseAICreditReservation, reserveAICreditsAndBudget } from './modules/ai/ai.runtime.js';

// Every SQL statement the app sends, from a client with Prisma query events on (same module otherwise),
// so tests can prove which tables and columns were actually read.
const queryLog = vi.hoisted(() => [] as string[]);
vi.mock('@neqtra/database', async (importOriginal) => {
  const real = await importOriginal<typeof import('@neqtra/database')>();
  const client = new real.PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  (client as unknown as { $on: (e: 'query', cb: (q: { query: string }) => void) => void }).$on('query', (q) =>
    queryLog.push(q.query)
  );
  return { ...real, prisma: client };
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const orgIds: string[] = [];
const emails: string[] = [];
const scopeKeys: string[] = [];

let seq = 0;
async function register(label: string) {
  const email = `g91-${label}-${++seq}-${runId}@neqtra-test.com`;
  emails.push(email);
  // admin-control-center.test.ts briefly pauses signups while files run in parallel: retry only that 409.
  const send = () =>
    request(app).post('/api/v1/auth/register').send({
      email,
      password: PASSWORD,
      fullName: `G91 ${label}`,
      organizationName: `G91 ${label} ${runId}`,
    });
  let res = await send();
  for (let i = 0; i < 20 && res.status === 409 && /paused/.test(res.body.error?.message ?? ''); i++) {
    await new Promise((r) => setTimeout(r, 100));
    res = await send();
  }
  expect(res.status).toBe(201);
  orgIds.push(res.body.data.user.organizations[0].id);
  return { id: res.body.data.user.id as string, email, orgId: res.body.data.user.organizations[0].id as string };
}

async function admin(label: string, perms: string[]) {
  const a = await register(label);
  await prisma.user.update({ where: { id: a.id }, data: { isPlatformAdmin: true, adminPermissions: perms } });
  const login = await request(app).post('/api/v1/auth/login').send({ email: a.email, password: PASSWORD });
  return { ...a, h: { Authorization: `Bearer ${login.body.data.accessToken}` } };
}

const balance = async (orgId: string) =>
  (await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })).creditsRemaining;
const setBalance = (orgId: string, creditsRemaining: number) =>
  prisma.subscription.update({ where: { organizationId: orgId }, data: { creditsRemaining, status: 'ACTIVE' } });
const ledger = (orgId: string) =>
  prisma.adminCreditAdjustment.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'asc' } });

describe('G9.1 acceptance hardening', () => {
  let full: Awaited<ReturnType<typeof admin>>;

  beforeAll(async () => {
    full = await admin('full', ['*']);
  });

  afterAll(async () => {
    for (const key of scopeKeys) {
      await prisma.experienceActivePointer.deleteMany({ where: { slugOrKey: key } }).catch(() => {});
      await prisma.experienceConfigVersion.deleteMany({ where: { slugOrKey: key } }).catch(() => {});
    }
    for (const id of orgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    for (const email of emails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  describe('Workstream 1: credit ledger correctness (real AI runtime paths)', () => {
    const adjust = (orgId: string, deltaCredits: number, key = crypto.randomUUID()) =>
      request(app)
        .post('/api/v1/admin/ai-usage/credit-adjustments')
        .set(full.h)
        .send({ organizationId: orgId, deltaCredits, reason: 'G9.1 concurrency', idempotencyKey: `g91-${key}` });
    const usage = (orgId: string, creditsCost: number, extra: Partial<Parameters<typeof recordAIUsage>[0]> = {}) =>
      recordAIUsage({
        organizationId: orgId,
        providerType: 'OPENAI',
        modelKey: 'g91-test-model',
        requestType: 'chat',
        inputTokens: 10,
        outputTokens: 10,
        estimatedCostUsd: 0,
        latencyMs: 1,
        creditsCost,
        ...extra,
      });

    it('admin adjustments racing real AI reservations and usage records lose nothing', async () => {
      const t = await register('w1-race');
      await setBalance(t.orgId, 1000);
      await Promise.all([
        ...Array.from({ length: 5 }, () => adjust(t.orgId, 100)),
        ...Array.from({ length: 10 }, () => reserveAICreditsAndBudget(t.orgId, null, { creditsCost: 10 })),
        ...Array.from({ length: 4 }, () => usage(t.orgId, 5)),
      ]);
      expect(await balance(t.orgId)).toBe(1000 + 500 - 100 - 20);
      const rows = await ledger(t.orgId);
      expect(rows).toHaveLength(5);
      // Every ledger row records exactly its own delta against the balance it locked.
      expect(rows.every((r) => r.balanceAfter - r.balanceBefore === 100 && r.deltaCredits === 100)).toBe(true);
      expect(new Set(rows.map((r) => r.balanceBefore)).size).toBe(5);
    });

    it('concurrent reservations never overdraw: exactly the affordable number succeed', async () => {
      const t = await register('w1-overdraw');
      await setBalance(t.orgId, 25);
      const res = await Promise.allSettled(
        Array.from({ length: 5 }, () => reserveAICreditsAndBudget(t.orgId, null, { creditsCost: 10 }))
      );
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
      const rejected = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(rejected.every((r) => r.reason.code === 'INSUFFICIENT_AI_CREDITS')).toBe(true);
      expect(await balance(t.orgId)).toBe(5);
    });

    it('a released reservation returns its credits once, even when released twice', async () => {
      const t = await register('w1-release');
      await setBalance(t.orgId, 100);
      const r = await reserveAICreditsAndBudget(t.orgId, null, { creditsCost: 30 });
      await Promise.all([releaseAICreditReservation(r), releaseAICreditReservation(r)]);
      expect(await balance(t.orgId)).toBe(100);
    });

    it('a replayed usage idempotency key deducts once, even concurrently', async () => {
      const t = await register('w1-usage-idem');
      await setBalance(t.orgId, 100);
      const key = `g91-usage-${crypto.randomUUID()}`;
      await Promise.allSettled([usage(t.orgId, 7, { idempotencyKey: key }), usage(t.orgId, 7, { idempotencyKey: key }), usage(t.orgId, 7, { idempotencyKey: key })]);
      expect(await balance(t.orgId)).toBe(93);
      expect(await prisma.aIUsageRecord.count({ where: { idempotencyKey: key } })).toBe(1);
    });

    it('a failure after the balance update rolls back both the balance and the ledger row', async () => {
      const t = await register('w1-rollback');
      await setBalance(t.orgId, 500);
      const args = { organizationId: t.orgId, adminUserId: full.id, reason: 'G9.1 rollback test', nextBalance: (c: number) => c + 50 };
      const usedKey = `g91-${crypto.randomUUID()}`;
      await prisma.$transaction((tx) => applyLedgeredCreditChange(tx, { ...args, idempotencyKey: usedKey }));
      expect(await balance(t.orgId)).toBe(550);

      // (a) The ledger insert itself fails (duplicate idempotency key) after the balance was updated.
      await expect(
        prisma.$transaction((tx) => applyLedgeredCreditChange(tx, { ...args, idempotencyKey: usedKey }))
      ).rejects.toMatchObject({ code: 'P2002' });
      // (b) Something later in the same transaction fails.
      await expect(
        prisma.$transaction(async (tx) => {
          await applyLedgeredCreditChange(tx, { ...args, idempotencyKey: `g91-${crypto.randomUUID()}` });
          throw new Error('simulated failure after ledger write');
        })
      ).rejects.toThrow('simulated failure');

      expect(await balance(t.orgId)).toBe(550);
      expect(await ledger(t.orgId)).toHaveLength(1);
    });
  });

  describe('Workstream 2: every organization-data endpoint honours category permissions', () => {
    let t: Awaited<ReturnType<typeof register>>;
    const secret = () => `cus_g91_${runId}`;

    beforeAll(async () => {
      t = await register('w2');
      await prisma.subscription.update({
        where: { organizationId: t.orgId },
        data: { externalCustomerId: secret(), externalSubId: `sub_g91_${runId}` },
      });
      await prisma.auditLog.create({ data: { organizationId: t.orgId, userId: t.id, action: 'G91_PROBE', resource: 'test' } });
      await usage(t.orgId, 0);
    });
    const usage = (orgId: string, creditsCost: number) =>
      recordAIUsage({ organizationId: orgId, providerType: 'OPENAI', modelKey: 'm', requestType: 'chat', inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.5, latencyMs: 1, creditsCost });
    const get = (h: Record<string, string>, path: string) => request(app).get(`/api/v1/admin${path}`).set(h);

    it('a view-only org admin gets no billing IDs, AI usage or audit data from ANY org endpoint', async () => {
      // /organizations/:id would call aIUsageRecord.findMany for recent records if AI access were granted.
      const viewer = await admin('w2-viewer', ['admin:orgs:read']);
      queryLog.length = 0;
      for (const path of [`/organizations/${t.orgId}`, `/tenants/${t.orgId}`, '/organizations?limit=100', '/tenants']) {
        const res = await get(viewer.h, path);
        expect(res.status, path).toBe(200);
        expect(JSON.stringify(res.body), path).not.toContain(secret());
        expect(JSON.stringify(res.body), path).not.toContain('externalSubId');
      }
      const legacy = (await get(viewer.h, `/tenants/${t.orgId}`)).body.data;
      expect(legacy.auditLogs).toEqual([]);
      expect(legacy.aiUsage.requests).toBe(0);
      expect(legacy.access).toEqual({ aiUsage: false, security: false });
      // Not returned AND not fetched: no SQL this admin caused read these tables or billing columns.
      const reads = queryLog.filter((q) => q.trimStart().startsWith('SELECT'));
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.filter((q) => /"(AuditLog|AIUsageRecord|AdminCreditAdjustment|Invoice|PaymentTransaction|APIKey|TeamInvitation|SupportTicket)"/.test(q))).toEqual([]);
      expect(reads.filter((q) => /externalCustomerId|externalSubId/.test(q))).toEqual([]);
      // Positive control: the same request by a full admin does read them.
      queryLog.length = 0;
      await get(full.h, `/tenants/${t.orgId}`);
      expect(queryLog.some((q) => q.includes('"AuditLog"'))).toBe(true);
      expect(queryLog.some((q) => q.includes('"AIUsageRecord"'))).toBe(true);
      expect(queryLog.some((q) => q.includes('externalCustomerId'))).toBe(true);
      for (const path of ['/billing', '/subscriptions', '/ai-usage', '/audit-logs', '/security/events', '/support/tickets', '/integrations', '/users', `/users/${t.id}`, '/plans']) {
        expect((await get(viewer.h, path)).status, path).toBe(403);
      }
    });

    it('billing IDs are omitted from the database query (Prisma omit) without billing:read', () => {
      const req = (adminPermissions: string[]) => ({ auth: { isPlatformAdmin: true, adminPermissions } }) as never;
      expect(subscriptionBillingOmit(req(['admin:orgs:read']))).toEqual({ provider: true, externalSubId: true, externalCustomerId: true });
      expect(subscriptionBillingOmit(req(['admin:orgs:read', 'admin:billing:read']))).toEqual({ provider: false, externalSubId: false, externalCustomerId: false });
      expect(subscriptionBillingOmit(req(['admin:billing:*']))).toMatchObject({ externalCustomerId: false });
    });

    it('users:read alone sees memberships but not billing IDs or the audit trail', async () => {
      const usersAdmin = await admin('w2-users', ['admin:users:read']);
      const res = await get(usersAdmin.h, `/users/${t.id}`);
      expect(res.status).toBe(200);
      expect(res.body.data.memberships).toHaveLength(1);
      expect(res.body.data.recentActivity).toEqual([]);
      expect(JSON.stringify(res.body)).not.toContain(secret());
    });

    it('overview:read alone sees recent organizations without billing IDs', async () => {
      const ov = await admin('w2-overview', ['admin:overview:read']);
      const res = await get(ov.h, '/overview');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('externalCustomerId');
    });

    it('each permission unlocks only its own category, on both detail endpoints', async () => {
      const billing = await admin('w2-billing', ['admin:orgs:read', 'admin:billing:read']);
      const security = await admin('w2-security', ['admin:orgs:read', 'admin:security:read', 'admin:users:read']);
      const ai = await admin('w2-ai', ['admin:orgs:read', 'admin:ai:read']);

      const b = (await get(billing.h, `/tenants/${t.orgId}`)).body.data;
      expect(b.subscription.externalCustomerId).toBe(secret());
      expect(b.auditLogs).toEqual([]);
      expect(b.aiUsage.requests).toBe(0);

      const s = (await get(security.h, `/tenants/${t.orgId}`)).body.data;
      expect(s.auditLogs.some((l: { action: string }) => l.action === 'G91_PROBE')).toBe(true);
      expect(s.subscription.externalCustomerId).toBeUndefined();
      expect((await get(security.h, `/users/${t.id}`)).body.data.recentActivity.length).toBeGreaterThan(0);

      const a = (await get(ai.h, `/tenants/${t.orgId}`)).body.data;
      expect(a.aiUsage.requests).toBeGreaterThan(0);
      expect(a.auditLogs).toEqual([]);
      const aDetail = (await get(ai.h, `/organizations/${t.orgId}`)).body.data;
      expect(aDetail.access).toMatchObject({ aiUsage: true, billing: false, security: false });
      expect(aDetail.billing).toEqual({ invoices: [], payments: [] });

      const f = (await get(full.h, `/users/${t.id}`)).body.data;
      expect(JSON.stringify(f)).toContain(secret());
    });
  });

  describe('Workstream 3: configuration concurrency', () => {
    const newScope = () => {
      const key = `g91-${runId}-${crypto.randomBytes(3).toString('hex')}`;
      scopeKeys.push(key);
      return key;
    };
    const draft = (slugOrKey: string) =>
      request(app)
        .post('/api/v1/admin/studio/configs/draft')
        .set(full.h)
        .send({ scopeType: 'GLOBAL', domain: 'WEBSITE_PAGE', slugOrKey, configJson: DEFAULT_WEBSITE_HOME_PAGE });
    const publish = (id: string, releaseNotes?: string) =>
      request(app).post(`/api/v1/admin/studio/configs/${id}/publish`).set(full.h).send(releaseNotes ? { releaseNotes } : {});
    const rollback = (id: string) =>
      request(app).post(`/api/v1/admin/studio/configs/${id}/rollback`).set(full.h).send({ reason: 'G9.1 race' });
    const state = async (slugOrKey: string) => {
      const versions = await prisma.experienceConfigVersion.findMany({ where: { slugOrKey }, orderBy: { version: 'asc' } });
      const pointer = await prisma.experienceActivePointer.findFirst({ where: { slugOrKey } });
      return { versions, pointer, live: versions.filter((v) => v.status === 'PUBLISHED') };
    };
    const assertConsistent = async (slugOrKey: string) => {
      const s = await state(slugOrKey);
      expect(s.live).toHaveLength(1);
      expect(s.pointer?.activeVersionId).toBe(s.live[0].id);
      expect(new Set(s.versions.map((v) => v.version)).size).toBe(s.versions.length);
      return s;
    };

    it('publish racing rollback: exactly one active version, matching the pointer, every round', async () => {
      for (let round = 0; round < 5; round++) {
        const key = newScope();
        const v1 = (await draft(key)).body.data.version.id;
        expect((await publish(v1)).status).toBe(200);
        const v2 = (await draft(key)).body.data.version.id;
        const v3 = (await draft(key)).body.data.version.id;
        const res = await Promise.all([publish(v2), rollback(v1), publish(v3), rollback(v1)]);
        expect(res.map((r) => r.status).every((s) => s === 200)).toBe(true);
        const s = await assertConsistent(key);
        // The winner is whichever ran last under the scope lock: a published draft or a rollback copy (v4+).
        expect([v2, v3].includes(s.live[0].id) || s.live[0].version > 3).toBe(true);
      }
    });

    it('retrying the same publish concurrently publishes once; the retries get 409 and change nothing', async () => {
      const key = newScope();
      const v1 = (await draft(key)).body.data.version.id;
      const res = await Promise.all(Array.from({ length: 5 }, () => publish(v1, 'first')));
      expect(res.filter((r) => r.status === 200)).toHaveLength(1);
      expect(res.filter((r) => r.status === 409).every((r) => r.body.error.code === 'EXPERIENCE_VERSION_NOT_DRAFT')).toBe(true);
      const s = await assertConsistent(key);
      expect(s.live[0]).toMatchObject({ id: v1, releaseNotes: 'first' });
    });

    it('a failed operation leaves the scope exactly as it was, and a valid retry then succeeds', async () => {
      const key = newScope();
      const v1 = (await draft(key)).body.data.version.id;
      await publish(v1);
      const d2 = (await draft(key)).body.data.version.id;
      const before = await state(key);

      expect((await rollback(d2)).status).toBe(409); // drafts cannot be rollback sources
      expect((await rollback(crypto.randomUUID())).status).toBe(404);
      expect((await publish(v1, 'rewrite attempt')).status).toBe(409);
      const after = await state(key);
      expect(after.versions.map((v) => [v.id, v.status, v.releaseNotes, v.checksum, v.publishedAt?.getTime()])).toEqual(
        before.versions.map((v) => [v.id, v.status, v.releaseNotes, v.checksum, v.publishedAt?.getTime()])
      );
      expect(after.pointer?.activeVersionId).toBe(before.pointer?.activeVersionId);

      expect((await publish(d2)).status).toBe(200);
      expect((await assertConsistent(key)).live[0].id).toBe(d2);
    });

    it('historical versions keep their content and checksum through publishes and rollbacks', async () => {
      const key = newScope();
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const id = (await draft(key)).body.data.version.id;
        await publish(id);
        ids.push(id);
      }
      const snapshot = await prisma.experienceConfigVersion.findMany({ where: { id: { in: ids } }, orderBy: { version: 'asc' } });
      await Promise.all([rollback(ids[0]), rollback(ids[1]), publish(ids[2])]);
      const later = await prisma.experienceConfigVersion.findMany({ where: { id: { in: ids } }, orderBy: { version: 'asc' } });
      expect(later.map((v) => [v.version, v.checksum, JSON.stringify(v.configJson), v.publishedAt?.getTime()])).toEqual(
        snapshot.map((v) => [v.version, v.checksum, JSON.stringify(v.configJson), v.publishedAt?.getTime()])
      );
      await assertConsistent(key);
    });
  });
});
