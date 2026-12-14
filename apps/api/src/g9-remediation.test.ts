import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { DEFAULT_WEBSITE_HOME_PAGE, isSafeNavTarget } from '@neqtra/types';
import { createApp } from './app.js';
import { getRedisCommandClient } from './lib/redis.js';
import { resolvePublicWebsiteConfig } from './modules/studio/experience-resolver.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const orgIds: string[] = [];
const emails: string[] = [];
const scopeKeys: string[] = [];

let seq = 0;
async function register(label: string) {
  const email = `g9-${label}-${++seq}-${runId}@neqtra-test.com`;
  emails.push(email);
  // admin-control-center.test.ts briefly pauses signups while files run in parallel: retry only that 409.
  const send = () =>
    request(app).post('/api/v1/auth/register').send({
      email,
      password: PASSWORD,
      fullName: `G9 ${label}`,
      organizationName: `G9 ${label} ${runId}`,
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
  prisma.subscription.update({ where: { organizationId: orgId }, data: { creditsRemaining } });
// What AI usage does (ai.runtime.ts): an atomic decrement.
const consume = (orgId: string, n: number) =>
  prisma.subscription.update({ where: { organizationId: orgId }, data: { creditsRemaining: { decrement: n } } });

describe('G9 remediation', () => {
  let full: Awaited<ReturnType<typeof admin>>;

  beforeAll(async () => {
    full = await admin('full', ['*']);
  });

  afterAll(async () => {
    for (const key of scopeKeys) {
      await prisma.experienceActivePointer.deleteMany({ where: { slugOrKey: key } }).catch(() => {});
      await prisma.experienceConfigVersion.deleteMany({ where: { slugOrKey: key } }).catch(() => {});
    }
    await prisma.platformAnnouncement.deleteMany({ where: { title: { startsWith: `G9 ${runId}` } } }).catch(() => {});
    await prisma.experienceMediaAsset.deleteMany({ where: { filename: { startsWith: `g9-${runId}` } } }).catch(() => {});
    for (const id of orgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    for (const email of emails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  describe('H1: credit adjustments are atomic and ledgered', () => {
    const adjust = (orgId: string, deltaCredits: number, key = crypto.randomUUID()) =>
      request(app)
        .post('/api/v1/admin/ai-usage/credit-adjustments')
        .set(full.h)
        .send({ organizationId: orgId, deltaCredits, reason: 'G9 concurrency test', idempotencyKey: `g9-${key}` });

    it('six simultaneous +100 adjustments from 1,000 end at 1,600 with six chained ledger entries', async () => {
      const t = await register('h1');
      await setBalance(t.orgId, 1000);
      const results = await Promise.all(Array.from({ length: 6 }, () => adjust(t.orgId, 100)));
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
      expect(await balance(t.orgId)).toBe(1600);

      const ledger = await prisma.adminCreditAdjustment.findMany({
        where: { organizationId: t.orgId },
        orderBy: { balanceBefore: 'asc' },
      });
      expect(ledger).toHaveLength(6);
      expect(ledger.map((l) => [l.balanceBefore, l.balanceAfter, l.deltaCredits])).toEqual([
        [1000, 1100, 100], [1100, 1200, 100], [1200, 1300, 100],
        [1300, 1400, 100], [1400, 1500, 100], [1500, 1600, 100],
      ]);
    });

    it('adjustments racing with AI credit consumption lose nothing', async () => {
      const t = await register('h1-mixed');
      await setBalance(t.orgId, 1000);
      await Promise.all([
        ...Array.from({ length: 4 }, () => adjust(t.orgId, 50)),
        ...Array.from({ length: 4 }, () => consume(t.orgId, 25)),
      ]);
      expect(await balance(t.orgId)).toBe(1000 + 200 - 100);
    });

    it('insufficient balance is rejected with no balance change and no ledger entry', async () => {
      const t = await register('h1-neg');
      await setBalance(t.orgId, 300);
      const res = await adjust(t.orgId, -500);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('NEGATIVE_CREDIT_BALANCE');
      expect(await balance(t.orgId)).toBe(300);
      expect(await prisma.adminCreditAdjustment.count({ where: { organizationId: t.orgId } })).toBe(0);
    });

    it('a replayed idempotency key (even concurrently) applies once', async () => {
      const t = await register('h1-idem');
      await setBalance(t.orgId, 1000);
      const key = crypto.randomUUID();
      const results = await Promise.all([adjust(t.orgId, 100, key), adjust(t.orgId, 100, key), adjust(t.orgId, 100, key)]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.every((r) => r.status === 201 || r.body.data.duplicate === true)).toBe(true);
      expect(await balance(t.orgId)).toBe(1100);
    });
  });

  describe('H2: plan/status saves never overwrite the credit balance', () => {
    it('credits consumed after the page loads survive a Product & Quotas save', async () => {
      const t = await register('h2');
      await setBalance(t.orgId, 1000);
      const page = await request(app).get(`/api/v1/admin/organizations/${t.orgId}`).set(full.h);
      expect(page.body.data.subscription.creditsRemaining).toBe(1000); // value shown on screen

      await consume(t.orgId, 120); // tenant keeps using AI while the admin edits

      // Exactly what TenantProductSection now sends: plan and status, no balance.
      const save = await request(app)
        .patch(`/api/v1/admin/tenants/${t.orgId}/subscription`)
        .set(full.h)
        .send({ planCode: 'growth', status: 'ACTIVE' });
      expect(save.status).toBe(200);
      expect(save.body.data.plan.code).toBe('growth');
      expect(await balance(t.orgId)).toBe(880);
      expect(await prisma.adminCreditAdjustment.count({ where: { organizationId: t.orgId } })).toBe(0);
    });

    it('explicit balance overrides on the API are applied to the locked balance and ledgered', async () => {
      const t = await register('h2-override');
      await setBalance(t.orgId, 1000);
      await Promise.all([
        request(app).patch(`/api/v1/admin/tenants/${t.orgId}/subscription`).set(full.h).send({ addCredits: 500 }),
        consume(t.orgId, 40),
      ]);
      expect(await balance(t.orgId)).toBe(1460);

      const set = await request(app)
        .patch(`/api/v1/admin/tenants/${t.orgId}/subscription`)
        .set(full.h)
        .send({ creditsRemaining: 2000 });
      expect(set.body.data.creditsRemaining).toBe(2000);

      const ledger = await prisma.adminCreditAdjustment.findMany({
        where: { organizationId: t.orgId },
        orderBy: { createdAt: 'asc' },
      });
      expect(ledger.map((l) => l.deltaCredits)).toEqual([500, 540]);
      expect(ledger[1]).toMatchObject({ balanceBefore: 1460, balanceAfter: 2000 });
    });
  });

  describe('M3: organization detail honours each data category permission', () => {
    it('a view-only organization admin gets the profile but no billing, AI, audit, key, invitation, support or integration data', async () => {
      const t = await register('m3');
      await prisma.invoice.create({ data: { organizationId: t.orgId, provider: 'MANUAL', amountCents: 4900, currency: 'usd', status: 'paid' } });
      await prisma.subscription.update({ where: { organizationId: t.orgId }, data: { externalCustomerId: `cus_g9_${runId}` } });
      await prisma.teamInvitation.create({
        data: { organizationId: t.orgId, email: `inv-${runId}@example.com`, role: 'VIEWER', tokenHash: crypto.randomUUID(), invitedById: t.id, expiresAt: new Date(Date.now() + 86_400_000) },
      });

      const viewer = await admin('m3-viewer', ['admin:orgs:read']);
      const res = await request(app).get(`/api/v1/admin/organizations/${t.orgId}`).set(viewer.h);
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.name).toContain('G9 m3');
      expect(d.members.length).toBeGreaterThan(0);
      expect(d.access).toEqual({ billing: false, aiUsage: false, integrations: false, security: false, users: false, support: false });
      expect(d.billing).toEqual({ invoices: [], payments: [] });
      expect(d.aiUsage).toMatchObject({ requests: 0, recentRecords: [], creditAdjustments: [] });
      expect(d.activity).toEqual([]);
      expect(d.security).toEqual({ apiKeys: [], securityEvents: [] });
      expect(d.invitations).toEqual([]);
      expect(d.supportTickets).toEqual([]);
      expect(d.integrations).toEqual([]);
      expect(d.webhookFailures).toEqual([]);
      expect(d.subscription.externalCustomerId).toBeUndefined();
      expect(JSON.stringify(d)).not.toContain(`cus_g9_${runId}`);
      expect(JSON.stringify(d)).not.toContain('tokenHash');

      // The dedicated pages stay closed to this admin too.
      expect((await request(app).get('/api/v1/admin/billing').set(viewer.h)).status).toBe(403);

      // A full admin still sees everything.
      const fullRes = await request(app).get(`/api/v1/admin/organizations/${t.orgId}`).set(full.h);
      expect(fullRes.body.data.billing.invoices).toHaveLength(1);
      expect(fullRes.body.data.invitations).toHaveLength(1);
      expect(fullRes.body.data.activity.length).toBeGreaterThan(0);
      expect(fullRes.body.data.subscription.externalCustomerId).toBe(`cus_g9_${runId}`);
    });

    it('each permission unlocks only its own category', async () => {
      const t = await register('m3-partial');
      const billingAdmin = await admin('m3-billing', ['admin:orgs:read', 'admin:billing:read']);
      const res = await request(app).get(`/api/v1/admin/organizations/${t.orgId}`).set(billingAdmin.h);
      expect(res.body.data.access).toMatchObject({ billing: true, security: false, users: false });
      expect(res.body.data.activity).toEqual([]);
    });
  });

  describe('M1 (code) / M2 / M5 / L8: configuration versions', () => {
    const newScope = () => {
      const key = `g9-${runId}-${crypto.randomBytes(3).toString('hex')}`;
      scopeKeys.push(key);
      return key;
    };
    const draft = (slugOrKey: string) =>
      request(app)
        .post('/api/v1/admin/studio/configs/draft')
        .set(full.h)
        .send({ scopeType: 'GLOBAL', domain: 'WEBSITE_PAGE', slugOrKey, configJson: DEFAULT_WEBSITE_HOME_PAGE });
    const published = (slugOrKey: string) =>
      prisma.experienceConfigVersion.findMany({ where: { slugOrKey, status: 'PUBLISHED' } });

    it('concurrent drafts get distinct, consecutive version numbers', async () => {
      const key = newScope();
      const res = await Promise.all(Array.from({ length: 8 }, () => draft(key)));
      const versions = res.map((r) => r.body.data.version.version).sort((a: number, b: number) => a - b);
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('concurrent publishes leave exactly one PUBLISHED version, matching the active pointer', async () => {
      const key = newScope();
      const ids = (await Promise.all([draft(key), draft(key), draft(key)])).map((r) => r.body.data.version.id);
      const res = await Promise.all(ids.map((id) => request(app).post(`/api/v1/admin/studio/configs/${id}/publish`).set(full.h).send({})));
      expect(res.every((r) => r.status === 200)).toBe(true);
      const live = await published(key);
      expect(live).toHaveLength(1);
      const pointer = await prisma.experienceActivePointer.findFirstOrThrow({ where: { slugOrKey: key } });
      expect(pointer.activeVersionId).toBe(live[0].id);
    });

    it('concurrent rollbacks leave one PUBLISHED version and unique version numbers', async () => {
      const key = newScope();
      const [a, b] = [(await draft(key)).body.data.version.id, (await draft(key)).body.data.version.id];
      await request(app).post(`/api/v1/admin/studio/configs/${a}/publish`).set(full.h).send({});
      await request(app).post(`/api/v1/admin/studio/configs/${b}/publish`).set(full.h).send({});
      const res = await Promise.all([a, b, a].map((id) =>
        request(app).post(`/api/v1/admin/studio/configs/${id}/rollback`).set(full.h).send({ reason: 'G9 concurrency' })));
      expect(res.every((r) => r.status === 200)).toBe(true);
      expect(await published(key)).toHaveLength(1);
      const all = await prisma.experienceConfigVersion.findMany({ where: { slugOrKey: key }, select: { version: true } });
      expect(new Set(all.map((v) => v.version)).size).toBe(all.length);
    });

    it('published and archived versions are immutable: re-publish is refused and history is unchanged', async () => {
      const key = newScope();
      const v1 = (await draft(key)).body.data.version.id;
      const v2 = (await draft(key)).body.data.version.id;
      await request(app).post(`/api/v1/admin/studio/configs/${v1}/publish`).set(full.h).send({ releaseNotes: 'original v1' });
      await request(app).post(`/api/v1/admin/studio/configs/${v2}/publish`).set(full.h).send({});
      const before = await prisma.experienceConfigVersion.findUniqueOrThrow({ where: { id: v1 } });

      for (const id of [v1, v2]) {
        const again = await request(app).post(`/api/v1/admin/studio/configs/${id}/publish`).set(full.h).send({ releaseNotes: 'rewritten' });
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe('EXPERIENCE_VERSION_NOT_DRAFT');
      }
      const after = await prisma.experienceConfigVersion.findUniqueOrThrow({ where: { id: v1 } });
      expect(after).toMatchObject({ status: before.status, releaseNotes: 'original v1', publishedAt: before.publishedAt });

      // Restoring v1 is still possible, as a new version.
      const restore = await request(app).post(`/api/v1/admin/studio/configs/${v1}/rollback`).set(full.h).send({ reason: 'restore v1' });
      expect(restore.status).toBe(200);
      expect(restore.body.data.version).toBe(3);
    });

    it('rollback refuses a never-published draft (L8)', async () => {
      const key = newScope();
      const d = (await draft(key)).body.data.version.id;
      const res = await request(app).post(`/api/v1/admin/studio/configs/${d}/rollback`).set(full.h).send({ reason: 'not allowed' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EXPERIENCE_ROLLBACK_SOURCE_DRAFT');
      expect(await published(key)).toHaveLength(0);
    });
  });

  describe('Low-severity validation (L1–L4, L7)', () => {
    it('L2: navigation targets must stay on our origin or be http(s)', () => {
      for (const ok of ['/', '/pricing', '/app/inbox?tab=all#top', 'https://example.com/docs', 'http://example.com']) {
        expect(isSafeNavTarget(ok), ok).toBe(true);
      }
      for (const bad of ['//evil.example', '/\\evil.example', '/\\\\evil.example', '/\t/evil.example', '/\n/evil.example', 'javascript:alert(1)', 'data:text/html,x', '']) {
        expect(isSafeNavTarget(bad), JSON.stringify(bad)).toBe(false);
      }
    });

    it('L1: media URLs reject protocol-relative tricks and accept same-origin paths and public URLs', async () => {
      const post = (publicUrl: string, i: number) =>
        request(app).post('/api/v1/admin/studio/media').set(full.h).send({ publicUrl, filename: `g9-${runId}-${i}.png` });
      let i = 0;
      for (const bad of ['//evil.example/x.png', '/\\evil.example/x.png', 'javascript:alert(1)', 'http://169.254.169.254/x.png']) {
        expect((await post(bad, i++)).status, bad).toBe(400);
      }
      for (const good of ['/brand/logo.png', 'https://93.184.216.34/logo.png']) {
        expect((await post(good, i++)).status, good).toBe(201);
      }
    });

    it('L3: scoped announcements must name an existing organization or plan', async () => {
      const t = await register('l3');
      const post = (body: object) =>
        request(app).post('/api/v1/admin/studio/announcements').set(full.h).send({ title: `G9 ${runId} l3`, message: 'scoped message', ...body });
      expect((await post({ scopeType: 'ORGANIZATION' })).status).toBe(400);
      expect((await post({ scopeType: 'ORGANIZATION', organizationId: crypto.randomUUID() })).status).toBe(404);
      expect((await post({ scopeType: 'PLAN' })).status).toBe(400);
      expect((await post({ scopeType: 'PLAN', planCode: `nope-${runId}` })).status).toBe(404);
      const okOrg = await post({ scopeType: 'ORGANIZATION', organizationId: t.orgId });
      expect(okOrg.status).toBe(201);
      expect(okOrg.body.data.organizationId).toBe(t.orgId);
      expect((await post({ scopeType: 'PLAN', planCode: 'growth' })).status).toBe(201);
    });

    it('L4 + L7: expired announcements cannot crowd out live ones; another instance\'s publish invalidates the cache', async () => {
      const past = new Date(Date.now() - 86_400_000).toISOString();
      for (let i = 0; i < 6; i++) {
        await prisma.platformAnnouncement.create({
          data: { scopeType: 'GLOBAL', title: `G9 ${runId} expired ${i}`, message: 'expired', variant: 'info', isActive: true, endsAt: new Date(past), createdById: full.id },
        });
      }
      const redis = await getRedisCommandClient();
      expect(redis).not.toBeNull();
      const genBefore = await redis!.get('experience:config:generation');
      const first = await resolvePublicWebsiteConfig(); // warm this instance's cache

      // Another API instance publishes: it writes the DB and bumps the shared generation.
      const live = await prisma.platformAnnouncement.create({
        data: { scopeType: 'GLOBAL', title: `G9 ${runId} live`, message: 'live', variant: 'info', isActive: true, createdById: full.id },
      });
      const cached = await resolvePublicWebsiteConfig();
      // Test files run in parallel and publish too; each publish rightly bumps the shared generation.
      // The cache must hold only while the generation is unchanged.
      if ((await redis!.get('experience:config:generation')) === genBefore) {
        expect(cached.announcements).toEqual(first.announcements);
      }
      await redis!.incr('experience:config:generation');

      const after = await resolvePublicWebsiteConfig();
      expect(after.announcements.map((a) => a.id)).toContain(live.id);
      expect(after.announcements.some((a) => a.title.startsWith(`G9 ${runId} expired`))).toBe(false);
    });
  });
});
