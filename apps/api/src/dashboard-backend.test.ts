import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { parseCsv } from './lib/csv.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const emails: string[] = [];
const settingKeys = ['default_plan_code', 'default_trial_days', 'default_ai_credit_limit', 'maintenance_mode'];

interface Person {
  id: string;
  token: string;
  orgId: string;
  workspaceId: string;
}

async function register(name: string): Promise<Person> {
  const email = `${name}-${runId}@neqtra-test.com`;
  emails.push(email);
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD, fullName: `Test ${name}`, organizationName: `${name} ${runId}` });
  expect(res.status).toBe(201);
  const member = await prisma.organizationMember.findFirstOrThrow({
    where: { userId: res.body.data.user.id },
    include: { organization: { include: { workspaces: true } } },
  });
  return {
    id: res.body.data.user.id,
    token: res.body.data.accessToken,
    orgId: member.organizationId,
    workspaceId: member.organization.workspaces[0].id,
  };
}

async function admin(name: string, permissions: string[]): Promise<Person> {
  const person = await register(name);
  await prisma.user.update({
    where: { id: person.id },
    data: { isPlatformAdmin: true, adminPermissions: permissions },
  });
  return person;
}

const as = (p: Person) => ({
  Authorization: `Bearer ${p.token}`,
  'X-Organization-Id': p.orgId,
  'X-Workspace-Id': p.workspaceId,
});

describe('Admin and customer dashboard backend', () => {
  let root: Person;
  let owner: Person;
  let other: Person;

  beforeAll(async () => {
    await prisma.platformSetting.deleteMany({ where: { key: { in: settingKeys } } });
    root = await admin('root', ['*']);
    owner = await register('owner');
    other = await register('other');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await prisma.platformSetting.deleteMany({ where: { key: { in: settingKeys } } });
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      include: { memberships: true },
    });
    const orgIds = users.flatMap((u) => u.memberships.map((m) => m.organizationId));
    await prisma.lead.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  });

  describe('admin users', () => {
    it('does not let a limited admin delete an admin with more rights', async () => {
      const limited = await admin('limited', ['admin:users:manage']);
      const target = await admin('target', ['*']);
      const res = await request(app).delete(`/api/v1/admin/users/${target.id}`).set(as(limited));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TARGET_MORE_PRIVILEGED');
      expect(await prisma.user.count({ where: { id: target.id } })).toBe(1);
    });

    it('does not leave a business without an owner', async () => {
      const blocked = await request(app).delete(`/api/v1/admin/users/${other.id}`).set(as(root));
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.message).toContain(`other ${runId}`);

      const second = await register('second');
      await prisma.organizationMember.create({
        data: { organizationId: second.orgId, userId: owner.id, role: 'ORG_OWNER' },
      });
      await request(app).delete(`/api/v1/admin/users/${second.id}`).set(as(root)).expect(200);
      await prisma.organization.delete({ where: { id: second.orgId } });
    });

    it('sends a working reset link when recovering an account', async () => {
      const person = await register('recover');
      const res = await request(app).post(`/api/v1/admin/users/${person.id}/recover`).set(as(root));
      expect(res.status).toBe(200);
      expect(res.body.data.resetEmailSent).toBe(true);
      expect(
        await prisma.passwordResetToken.count({ where: { userId: person.id, usedAt: null } })
      ).toBe(1);
    });

    it('refuses common passwords for accounts it creates', async () => {
      const res = await request(app)
        .post('/api/v1/admin/users')
        .set(as(root))
        .send({ fullName: 'Weak', email: `weak-${runId}@neqtra-test.com`, password: 'password123' });
      expect(res.status).toBe(400);
    });
  });

  describe('admin organizations', () => {
    it('creates the owner account from the form, and names an unknown plan', async () => {
      const email = `newowner-${runId}@neqtra-test.com`;
      const form = { name: `Provisioned ${runId}`, ownerEmail: email, planCode: 'starter' };
      const post = (body: object) =>
        request(app).post('/api/v1/admin/tenants').set(as(root)).send(body);

      expect((await post({ ...form, ownerFullName: '', ownerPassword: '' })).status).toBe(404);
      expect((await post({ ...form, planCode: 'no-such-plan', ownerFullName: 'New Owner', ownerPassword: PASSWORD })).status).toBe(404);
      expect(await prisma.user.count({ where: { email } })).toBe(0);

      emails.push(email);
      const created = await post({ ...form, ownerFullName: 'New Owner', ownerPassword: PASSWORD });
      expect(created.status).toBe(201);
      await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    });

    it('only suspends through the endpoint that asks for a reason', async () => {
      const patch = (status: string) =>
        request(app).patch(`/api/v1/admin/tenants/${other.orgId}`).set(as(root)).send({ status });
      expect((await patch('SUSPENDED')).status).toBe(400);
      await prisma.organization.update({ where: { id: other.orgId }, data: { status: 'SUSPENDED' } });
      expect((await patch('ACTIVE')).status).toBe(409);
      await prisma.organization.update({ where: { id: other.orgId }, data: { status: 'TRIAL' } });
    });
  });

  it('pages through lists and refuses unknown filters', async () => {
    const get = (path: string) => request(app).get(`/api/v1/admin${path}`).set(as(root));
    for (const list of ['tenants', 'users', 'subscriptions', 'agents', 'integrations', 'audit-logs', 'support/tickets']) {
      const res = await get(`/${list}?page=1&limit=2`);
      expect(res.status, list).toBe(200);
      expect(res.body.meta, list).toMatchObject({ page: 1, limit: 2 });
    }
    const [first, second] = [await get('/users?page=1&limit=2'), await get('/users?page=2&limit=2')];
    const ids = [...first.body.data, ...second.body.data].map((u: { id: string }) => u.id);
    expect(new Set(ids).size).toBe(4);

    for (const path of ['/organizations?status=NOPE', '/subscriptions?status=NOPE', '/agents?status=NOPE', '/integrations?status=NOPE', '/integrations?provider=NOPE', '/users/not-an-id']) {
      expect((await get(path)).status, path).toBe(400);
    }
  });

  it('answers broken requests with a clear 4xx instead of a server error', async () => {
    const broken = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(broken.status).toBe(400);
    expect(broken.body.error.code).toBe('INVALID_JSON');
    expect((await request(app).get('/api/v1/public/booking/%00')).body.error.code).toBe('INVALID_TEXT');
    const large = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'x'.repeat(2_200_000) });
    expect(large.status).toBe(413);

    const plan = { code: `dup_${runId}`, name: 'Dup', monthlyPriceCents: 1, yearlyPriceCents: 1 };
    const create = () => request(app).post('/api/v1/admin/plans').set(as(root)).send(plan);
    expect((await create()).status).toBe(201);
    expect((await create()).status).toBe(409);
    await prisma.plan.delete({ where: { code: plan.code } });
  });

  it('counts all payments and keeps currencies apart', async () => {
    const totals = async () =>
      (await request(app).get('/api/v1/admin/billing').set(as(root)).expect(200)).body.data.summary;
    const before = await totals();
    await prisma.paymentTransaction.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({
        organizationId: owner.orgId,
        provider: 'STRIPE' as const,
        externalPaymentId: `bulk_${runId}_${i}`,
        amountCents: 1000,
        currency: i < 110 ? 'USD' : 'INR',
        status: 'PAID',
      })),
    });
    const after = await totals();
    expect(after.collectedRevenueCents - before.collectedRevenueCents).toBe(110_000);
    expect(after.totalTransactions - before.totalTransactions).toBe(120);
    expect(after.otherCurrencies).toContainEqual(expect.objectContaining({ currency: 'INR' }));
    await prisma.paymentTransaction.deleteMany({ where: { externalPaymentId: { startsWith: `bulk_${runId}` } } });
  });

  it('uses the platform settings for new customers and checks their values', async () => {
    const put = (key: string, value: unknown) =>
      request(app).put('/api/v1/admin/settings').set(as(root)).send({ key, value });
    expect((await put('default_trial_days', 'soon')).status).toBe(400);
    expect((await put('default_plan_code', 'no-such-plan')).status).toBe(404);
    expect((await put('default_trial_days', 30)).status).toBe(200);
    expect((await put('default_ai_credit_limit', 77)).status).toBe(200);
    expect((await put('default_plan_code', 'growth')).status).toBe(200);
    expect((await put('maintenance_mode', true)).status).toBe(200);

    const person = await register('settings');
    const sub = await prisma.subscription.findUniqueOrThrow({
      where: { organizationId: person.orgId },
      include: { plan: true },
    });
    expect(sub.plan.code).toBe('growth');
    expect(sub.creditsRemaining).toBe(77);
    expect(Math.round((sub.currentPeriodEnd.getTime() - Date.now()) / 86_400_000)).toBe(30);
    await prisma.platformSetting.deleteMany({ where: { key: { in: settingKeys } } });
  });

  it('does not rewrite the history of a finished workflow run', async () => {
    const workflow = await prisma.workflow.create({
      data: { organizationId: owner.orgId, workspaceId: owner.workspaceId, name: 'Done', triggerType: 'MANUAL', definition: {} },
    });
    const run = (status: 'COMPLETED' | 'WAITING') =>
      prisma.workflowExecution.create({
        data: { organizationId: owner.orgId, workspaceId: owner.workspaceId, workflowId: workflow.id, status },
      });
    const cancel = (id: string) =>
      request(app).post(`/api/v1/admin/workflows/executions/${id}/cancel`).set(as(root)).send({});
    expect((await cancel((await run('COMPLETED')).id)).status).toBe(409);
    expect((await cancel((await run('WAITING')).id)).status).toBe(200);
  });

  describe('customer data', () => {
    it('reads quoted CSV cells', () => {
      expect(parseCsv('\uFEFFemail,company\r\na@b.co,"Acme, ""Big"" Inc"\n\n"c@d.co","two\nlines"')).toEqual([
        ['email', 'company'],
        ['a@b.co', 'Acme, "Big" Inc'],
        ['c@d.co', 'two\nlines'],
      ]);
    });

    it('imports quoted companies and brings a deleted contact back', async () => {
      const email = `csv-${runId}@acme.io`;
      const post = (path: string, body: object) =>
        request(app).post(`/api/v1${path}`).set(as(owner)).send(body);
      const csv = `email,company,phone\n${email},"Acme, Inc",+14155550123`;
      expect((await post('/contacts/import', { csv })).body.data.imported).toBe(1);
      const contact = await prisma.contact.findFirstOrThrow({ where: { email } });
      expect(contact).toMatchObject({ company: 'Acme, Inc', phone: '+14155550123' });

      await prisma.contact.update({ where: { id: contact.id }, data: { optedOut: true } });
      await request(app).delete(`/api/v1/contacts/${contact.id}`).set(as(owner)).expect(200);
      const again = await post('/leads', { firstName: 'Back', email });
      expect(again.status).toBe(201);
      expect(again.body.data.contact).toMatchObject({ id: contact.id, optedOut: true, deletedAt: null });
    });

    it('explains an email that is already taken', async () => {
      const make = async (email: string) =>
        (await request(app).post('/api/v1/contacts').set(as(owner)).send({ firstName: 'A', email })).body.data;
      const a = await make(`a-${runId}@acme.io`);
      const b = await make(`b-${runId}@acme.io`);
      const res = await request(app).patch(`/api/v1/contacts/${b.id}`).set(as(owner)).send({ email: a.email });
      expect(res.status).toBe(409);
    });

    it('refuses an owner or stage of another business', async () => {
      const stage = await prisma.pipelineStage.findFirstOrThrow({
        where: { pipeline: { organizationId: other.orgId } },
      });
      const lead = { firstName: 'X', email: `x-${runId}@acme.io` };
      const create = (extra: object) =>
        request(app).post('/api/v1/leads').set(as(owner)).send({ ...lead, ...extra });
      expect((await create({ ownerId: other.id })).status).toBe(404);
      expect((await create({ stageId: stage.id })).status).toBe(404);
      const mine = await create({});
      expect(mine.status).toBe(201);
      const id = mine.body.data.id;
      const patch = (body: object) => request(app).patch(`/api/v1/leads/${id}`).set(as(owner)).send(body);
      expect((await patch({ ownerId: other.id })).status).toBe(404);
      expect((await patch({ stageId: stage.id })).status).toBe(404);
      const bulk = await request(app).post('/api/v1/leads/bulk').set(as(owner)).send({ leadIds: [id], ownerId: other.id });
      expect(bulk.status).toBe(404);
    });

    it('refuses unknown call filters and assigning calls to a stranger', async () => {
      const get = (path: string) => request(app).get(`/api/v1${path}`).set(as(owner));
      for (const path of ['/dialer/leads?queueStatus=NOPE', '/dialer/calls?status=NOPE', '/dialer/calls?disposition=NOPE', '/ai/approvals?status=NOPE']) {
        expect((await get(path)).status, path).toBe(400);
        expect((await get(path.replace('NOPE', 'ALL'))).status, path).toBe(200);
      }
      const res = await request(app)
        .patch('/api/v1/dialer/leads/assign')
        .set(as(owner))
        .send({ leadIds: [crypto.randomUUID()], assignedSdrUserId: other.id });
      expect(res.status).toBe(404);
    });

    it('sends a limited number of cards but counts every deal', async () => {
      const stage = await prisma.pipelineStage.findFirstOrThrow({
        where: { pipeline: { organizationId: other.orgId }, isWon: false, isLost: false },
      });
      const scope = { organizationId: other.orgId, workspaceId: other.workspaceId };
      const ids = Array.from({ length: 105 }, () => crypto.randomUUID());
      await prisma.contact.createMany({
        data: ids.map((id, i) => ({ id, ...scope, firstName: `Deal${i}`, email: `deal${i}-${runId}@acme.io` })),
      });
      await prisma.lead.createMany({
        data: ids.map((contactId, i) => ({
          ...scope,
          contactId,
          stageId: stage.id,
          dealValueCents: 100,
          updatedAt: new Date(Date.now() - (i === 104 ? 20 : 0) * 86_400_000),
        })),
      });
      const board = async (query: string) => {
        const res = await request(app).get(`/api/v1/pipelines${query}`).set(as(other)).expect(200);
        return res.body.data[0].stages.find((s: { id: string }) => s.id === stage.id);
      };
      const all = await board('');
      expect(all.leads).toHaveLength(100);
      expect(all).toMatchObject({ leadCount: 105, matchingCount: 105, totalValueCents: 10_500 });
      // Deal104 is the oldest, so only a search on the server can find it
      const found = await board('?search=deal104');
      expect(found.leads.map((l: { contact: { firstName: string } }) => l.contact.firstName)).toEqual(['Deal104']);
      expect(found.leadCount).toBe(105);
      expect((await board('?attention=true')).matchingCount).toBe(1);
    });

    it('exports what the report says it contains', async () => {
      const report = await request(app)
        .post('/api/v1/reports')
        .set(as(owner))
        .send({ name: 'Stages', reportType: 'pipeline' });
      const csv = await request(app).get(`/api/v1/reports/${report.body.data.id}/export`).set(as(owner));
      expect(csv.text.split('\n')[0]).toBe('pipeline,stage,probability,leads,dealValueUsd');
    });

    it('counts credits, not requests, and lists each team member once', async () => {
      await prisma.aIUsageRecord.create({
        data: {
          organizationId: owner.orgId,
          providerType: 'OPENAI',
          modelKey: 'm',
          requestType: 'reply',
          creditsDeducted: 25,
        },
      });
      const usage = await request(app).get('/api/v1/usage').set(as(owner)).expect(200);
      expect(usage.body.data.metrics.find((m: { key: string }) => m.key === 'aiCredits').used).toBe(25);
      const team = await request(app).get('/api/v1/analytics/team').set(as(owner)).expect(200);
      expect(team.body.data).toHaveLength(1);
      expect(team.body.data[0].leadsAssigned).toBeGreaterThan(0);
    });
  });

  describe('Stripe billing', () => {
    const secret = 'whsec_dashboard_test';
    const calls: Array<{ method: string; path: string; body: string }> = [];
    let failStripe = false;

    /** A stand-in for api.stripe.com, so nothing leaves the machine. */
    function stubStripe() {
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret);
      vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_dashboard');
      calls.length = 0;
      failStripe = false;
      vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        calls.push({ method: init.method ?? 'GET', path: url.pathname + url.search, body: decodeURIComponent(String(init.body ?? '')) });
        const [status, body] = failStripe
          ? [400, { error: { type: 'invalid_request_error', message: 'secret detail' } }]
          : url.pathname === '/v1/checkout/sessions'
            ? [200, { id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' }]
            : url.pathname === '/v1/invoice_payments'
              ? [200, { object: 'list', data: [{ invoice: `in_1_${runId}` }], has_more: false }]
              : [200, { id: 'ok', url: 'https://billing.stripe.com/p/1' }];
        return new Response(JSON.stringify(body), {
          status: status as number,
          headers: { 'content-type': 'application/json', 'request-id': 'req_1' },
        });
      });
    }

    let sequence = 0;
    async function send(type: string, object: object, id = `evt_${runId}_${++sequence}`) {
      const payload = JSON.stringify({ id, type, data: { object } });
      const ts = Math.floor(Date.now() / 1000);
      const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
      return request(app)
        .post('/api/v1/billing/webhooks/stripe')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', `t=${ts},v1=${sig}`)
        .send(payload);
    }
    const subscription = () =>
      prisma.subscription.findUniqueOrThrow({ where: { organizationId: owner.orgId }, include: { plan: true } });
    const metadata = () => ({ organizationId: owner.orgId, planCode: 'growth' });
    const subId = `sub_1_${runId}`;
    const periodEnd = Math.floor(Date.now() / 1000) + 31 * 86_400;

    it('puts the organization on the subscription and hides provider errors', async () => {
      stubStripe();
      const checkout = () =>
        request(app).post('/api/v1/billing/checkout').set(as(owner)).send({ planCode: 'growth' });
      const ok = await checkout();
      expect(ok.body.data.checkoutUrl).toBe('https://checkout.stripe.com/c/cs_1');
      expect(calls[0].body).toContain(`subscription_data[metadata][organizationId]=${owner.orgId}`);
      failStripe = true;
      const failed = await checkout();
      expect(failed.status).toBe(502);
      expect(JSON.stringify(failed.body)).not.toContain('secret detail');
    });

    it('refuses to charge a dollar price as rupees', async () => {
      vi.stubEnv('RAZORPAY_KEY_ID', 'k');
      vi.stubEnv('RAZORPAY_KEY_SECRET', 's');
      const res = await request(app)
        .post('/api/v1/billing/checkout')
        .set(as(owner))
        .send({ planCode: 'growth', provider: 'RAZORPAY' });
      expect(res.body.error.code).toBe('CURRENCY_NOT_SUPPORTED');
    });

    it('records one payment for a checkout and its invoice, with the real period', async () => {
      stubStripe();
      await send('checkout.session.completed', {
        id: 'cs_1', customer: 'cus_1', subscription: subId, payment_status: 'paid', metadata: metadata(),
      });
      await send('invoice.paid', {
        id: `in_1_${runId}`, customer: 'cus_1', amount_paid: 14900, currency: 'usd',
        parent: { subscription_details: { subscription: subId, metadata: metadata() } },
        lines: { data: [{ period: { end: periodEnd } }] },
      });
      const sub = await subscription();
      expect(sub).toMatchObject({ status: 'ACTIVE', externalSubId: subId, plan: { code: 'growth' } });
      expect(sub.currentPeriodEnd.getTime()).toBe(periodEnd * 1000);
      expect(await prisma.paymentTransaction.count({ where: { organizationId: owner.orgId } })).toBe(1);
    });

    it('follows the status Stripe reports without refilling credits', async () => {
      stubStripe();
      await prisma.subscription.update({ where: { organizationId: owner.orgId }, data: { creditsRemaining: 5 } });
      await send('customer.subscription.updated', { id: subId, status: 'past_due' });
      expect(await subscription()).toMatchObject({ status: 'PAST_DUE', creditsRemaining: 5 });
      const status = await request(app).get('/api/v1/billing/trial-status').set(as(owner));
      expect(status.body.data.trialExpired).toBe(false);
      await send('customer.subscription.updated', { id: subId, status: 'active' });
      expect(await subscription()).toMatchObject({ status: 'ACTIVE', creditsRemaining: 5, gracePeriodEndsAt: null });
    });

    it('ignores events about a subscription that was replaced', async () => {
      stubStripe();
      await send('customer.subscription.deleted', { id: `sub_old_${runId}`, metadata: metadata() });
      expect((await subscription()).status).toBe('ACTIVE');
    });

    it('lets Stripe retry an event that failed half way', async () => {
      stubStripe();
      const id = `evt_retry_${runId}`;
      const event = { id: 'cs_2', customer: 'cus_1', subscription: `sub_2_${runId}`, payment_status: 'paid', metadata: metadata() };
      failStripe = true;
      expect((await send('checkout.session.completed', event, id)).status).toBe(502);
      expect((await subscription()).externalSubId).toBe(subId);
      failStripe = false;
      expect((await send('checkout.session.completed', event, id)).status).toBe(201);
      expect((await subscription()).externalSubId).toBe(`sub_2_${runId}`);
      expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: expect.stringContaining(`/v1/subscriptions/${subId}`) });
    });

    it('matches a refund to its invoice', async () => {
      stubStripe();
      await send('charge.refunded', { id: 'ch_1', payment_intent: 'pi_1', refunded: true });
      expect(
        (await prisma.paymentTransaction.findUniqueOrThrow({ where: { externalPaymentId: `in_1_${runId}` } })).status
      ).toBe('REFUNDED');
    });

    it('stops the charges on cancel and keeps the paid period', async () => {
      stubStripe();
      await request(app).post('/api/v1/billing/cancel').set(as(owner)).expect(200);
      expect(calls[0]).toMatchObject({ method: 'POST', path: `/v1/subscriptions/sub_2_${runId}`, body: 'cancel_at_period_end=true' });
      const sub = await subscription();
      expect(sub.status).toBe('ACTIVE');
      expect(sub.cancelledAt).not.toBeNull();
    });

    it('does not delete a business while Stripe still charges it', async () => {
      stubStripe();
      failStripe = true;
      const remove = () =>
        request(app).delete(`/api/v1/admin/organizations/${owner.orgId}?deleteUsers=true`).set(as(root));
      expect((await remove()).status).toBe(502);
      expect(await prisma.organization.count({ where: { id: owner.orgId } })).toBe(1);
      failStripe = false;
      expect((await remove()).status).toBe(200);
      expect(calls.at(-1)?.method).toBe('DELETE');
    });
  });
});
