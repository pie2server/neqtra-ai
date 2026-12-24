import crypto from 'node:crypto';
import request from 'supertest';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { sha256 } from '@neqtra/shared';
import { createApp } from './app.js';
import { KEPT, LEFT_BEHIND } from './lib/delete-organization.js';
import { signEmailToken, signTwoFactorToken } from './lib/jwt.js';
import { stoppedOrganizationIds } from './lib/org-status.js';
import { codeForStep, currentStep } from './lib/two-factor.js';
import { deviceName } from './modules/auth/account-emails.js';
import { renewYearlyPlanCredits } from './modules/billing/trial-lifecycle.service.js';
import { eraseRecordings } from './modules/dialer/recording-storage.service.js';
import { isCountryAllowed } from './modules/dialer/call-rules.js';
import { ORG_SCOPE, sendThroughOutbox } from './modules/messaging/outbox.service.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const emails: string[] = [];

interface Person {
  id: string;
  email: string;
  token: string;
  refresh: string;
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
    email,
    token: res.body.data.accessToken,
    refresh: res.body.data.refreshToken,
    orgId: member.organizationId,
    workspaceId: member.organization.workspaces[0].id,
  };
}

const as = (p: Person, token = p.token) => ({
  Authorization: `Bearer ${token}`,
  'X-Organization-Id': p.orgId,
  'X-Workspace-Id': p.workspaceId,
});
const signIn = (p: Person, password = PASSWORD, agent = MAC) =>
  request(app).post('/api/v1/auth/login').set('User-Agent', agent).send({ email: p.email, password });

/** A code that was not used yet: each step works once. */
async function freshCode(p: Person, secret: string): Promise<string> {
  await prisma.user.update({ where: { id: p.id }, data: { twoFactorLastStep: null } });
  return codeForStep(secret, currentStep());
}

async function turnOnTwoFactor(p: Person) {
  const setup = await request(app).post('/api/v1/auth/two-factor/setup').set(as(p)).send({ password: PASSWORD });
  expect(setup.status).toBe(200);
  const secret: string = setup.body.data.secret;
  const on = await request(app)
    .post('/api/v1/auth/two-factor/enable')
    .set(as(p))
    .send({ code: codeForStep(secret, currentStep()) });
  expect(on.status).toBe(200);
  return { secret, recoveryCodes: on.body.data.recoveryCodes as string[] };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.platformSetting.deleteMany({ where: { key: 'admin_two_factor_required' } });
  const users = await prisma.user.findMany({ where: { email: { in: emails } }, include: { memberships: true } });
  const orgIds = users.flatMap((u) => u.memberships.map((m) => m.organizationId));
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
});

describe('two-step sign-in', () => {
  it('makes the codes of the standard (RFC 6238, SHA-1)', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    const at = (seconds: number) => codeForStep(secret, Math.floor(seconds / 30));
    expect([at(59), at(1111111109), at(1234567890), at(20000000000)]).toEqual([
      '287082',
      '081804',
      '005924',
      '353130',
    ]);
  });

  it('asks for a code after the password, and takes each code once', async () => {
    const p = await register('twostep');
    const { secret, recoveryCodes } = await turnOnTwoFactor(p);
    expect(recoveryCodes).toHaveLength(10);

    const first = await signIn(p);
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ twoFactorRequired: true, token: expect.any(String) });
    const finish = (code: string, token = first.body.data.token) =>
      request(app).post('/api/v1/auth/login/two-factor').send({ token, code });

    // The code that turned it on is spent
    expect((await finish(codeForStep(secret, currentStep()))).body.error.code).toBe('WRONG_CODE');
    expect((await finish('000000')).status).toBe(400);

    const code = await freshCode(p, secret);
    const both = await Promise.all([finish(code), finish(code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    const ok = both.find((r) => r.status === 200)!;
    expect(ok.body.data.user.twoFactorEnabled).toBe(true);
    await request(app).get('/api/v1/auth/me').set(as(p, ok.body.data.accessToken)).expect(200);

    expect((await finish(recoveryCodes[0].toUpperCase())).status).toBe(200);
    expect((await finish(recoveryCodes[0])).status).toBe(400);
  });

  it('does not take the password proof as a sign-in, or after the sessions were ended', async () => {
    const p = await register('proof');
    const { secret } = await turnOnTwoFactor(p);
    const proof = signTwoFactorToken(p.id);
    await request(app).get('/api/v1/auth/me').set(as(p, proof)).expect(401);
    await prisma.user.update({ where: { id: p.id }, data: { sessionsRevokedAt: new Date(Date.now() + 1000) } });
    const res = await request(app)
      .post('/api/v1/auth/login/two-factor')
      .send({ token: proof, code: await freshCode(p, secret) });
    expect(res.status).toBe(401);
  });

  it('needs the password and a code to be turned off', async () => {
    const p = await register('turnoff');
    const { secret } = await turnOnTwoFactor(p);
    const off = (body: object) => request(app).post('/api/v1/auth/two-factor/disable').set(as(p)).send(body);
    expect((await off({ password: 'wrong', code: await freshCode(p, secret) })).status).toBe(400);
    expect((await off({ password: PASSWORD, code: '000000' })).status).toBe(400);
    expect((await off({ password: PASSWORD, code: await freshCode(p, secret) })).status).toBe(200);
    expect((await signIn(p)).body.data.accessToken).toEqual(expect.any(String));
  });

  it('can be demanded by a business, but only by someone who has it', async () => {
    const p = await register('demand');
    const demand = () =>
      request(app).patch(`/api/v1/organizations/${p.orgId}`).set(as(p)).send({ requireTwoFactor: true });
    expect((await demand()).status).toBe(409);
    await turnOnTwoFactor(p);
    expect((await demand()).status).toBe(200);
    await request(app).get('/api/v1/contacts').set(as(p)).expect(200);

    const mate = await register('mate');
    await prisma.organizationMember.create({ data: { organizationId: p.orgId, userId: mate.id, role: 'VIEWER' } });
    const blocked = await request(app).get('/api/v1/contacts').set({ ...as(p), Authorization: `Bearer ${mate.token}` });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TWO_FACTOR_REQUIRED');
    // Their own business and their account settings stay open
    await request(app).get('/api/v1/contacts').set(as(mate)).expect(200);
    await request(app).get('/api/v1/auth/me').set(as(mate)).expect(200);
  });

  it('can be demanded from platform admins, and reset by one', async () => {
    const root = await register('root');
    await prisma.user.update({ where: { id: root.id }, data: { isPlatformAdmin: true, adminPermissions: ['*'] } });
    const lost = await register('lost');
    await turnOnTwoFactor(lost);
    await request(app)
      .post(`/api/v1/admin/users/${lost.id}/two-factor/reset`)
      .set(as(root))
      .send({ reason: 'Lost the phone' })
      .expect(200);
    await request(app).get('/api/v1/auth/me').set(as(lost)).expect(401);
    expect((await signIn(lost)).body.data.accessToken).toEqual(expect.any(String));

    await prisma.platformSetting.upsert({
      where: { key: 'admin_two_factor_required' },
      create: { key: 'admin_two_factor_required', value: true },
      update: { value: true },
    });
    const blocked = await request(app).get('/api/v1/admin/tenants').set(as(root));
    await prisma.platformSetting.deleteMany({ where: { key: 'admin_two_factor_required' } });
    expect(blocked.body.error.code).toBe('TWO_FACTOR_REQUIRED');
    await request(app).get('/api/v1/admin/tenants').set(as(root)).expect(200);
  });
});

describe('sign-in protection', () => {
  it('locks an account after ten wrong passwords and opens it again with a reset', async () => {
    const p = await register('locked');
    for (let i = 0; i < 10; i++) expect((await signIn(p, 'wrong-password')).status).toBe(401);
    const locked = await signIn(p);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(await prisma.auditLog.count({ where: { userId: p.id, action: 'SIGN_IN_FAILED' } })).toBe(10);
    const token = crypto.randomBytes(32).toString('base64url');
    await prisma.passwordResetToken.create({
      data: { userId: p.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60_000) },
    });
    await request(app).post('/api/v1/auth/password/reset').send({ token, password: 'AnotherStrong456!' }).expect(200);
    expect((await signIn(p, 'AnotherStrong456!')).status).toBe(200);
    // Somebody else is not affected
    const other = await register('unlocked');
    expect((await signIn(other)).status).toBe(200);
  }, 30_000);

  it('lists signed-in devices and ends one or all others at once', async () => {
    const p = await register('devices');
    const mac = (await signIn(p)).body.data;
    const phone = (await signIn(p, PASSWORD, 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Version/19.0 Safari/604.1')).body.data;
    const list = await request(app).get('/api/v1/auth/sessions').set(as(p, mac.accessToken)).expect(200);
    expect(list.body.data.map((s: { device: string }) => s.device)).toEqual(
      expect.arrayContaining(['Chrome on macOS', 'Safari on iOS'])
    );
    expect(list.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    const phoneSession = list.body.data.find((s: { device: string }) => s.device === 'Safari on iOS');
    const stranger = await register('stranger');
    await request(app).delete(`/api/v1/auth/sessions/${phoneSession.id}`).set(as(stranger)).expect(404);
    await request(app).delete(`/api/v1/auth/sessions/${phoneSession.id}`).set(as(p, mac.accessToken)).expect(200);
    await request(app).get('/api/v1/auth/me').set(as(p, phone.accessToken)).expect(401);
    await request(app).post('/api/v1/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(401);

    await request(app).post('/api/v1/auth/sessions/end-others').set(as(p, mac.accessToken)).expect(200);
    await request(app).get('/api/v1/auth/me').set(as(p)).expect(401);
    await request(app).get('/api/v1/auth/me').set(as(p, mac.accessToken)).expect(200);
  });

  it('names devices from what the browser sends', () => {
    expect(deviceName(MAC)).toBe('Chrome on macOS');
    expect(deviceName('curl/8.1')).toBe('curl');
    expect(deviceName(undefined)).toBe('Unknown device');
  });

  it('confirms an email address only with a link for that address', async () => {
    const p = await register('confirm');
    const verify = (token: string) => request(app).post('/api/v1/auth/email/verify').send({ token });
    expect((await verify(p.token)).status).toBe(400);
    expect((await verify(signEmailToken({ sub: p.id, email: 'old@neqtra-test.com' }))).status).toBe(404);
    expect((await verify(signEmailToken({ sub: p.id, email: p.email }))).status).toBe(200);
    const me = await request(app).get('/api/v1/auth/me').set(as(p));
    expect(me.body.data.user.emailVerified).toBe(true);
  });
});

describe('the organization itself', () => {
  it('shows its activity and exports its data to the owner only', async () => {
    const owner = await register('exporter');
    const agent = await register('agent');
    await prisma.organizationMember.create({ data: { organizationId: owner.orgId, userId: agent.id, role: 'VIEWER' } });
    await prisma.contact.createMany({
      data: Array.from({ length: 1201 }, (_, i) => ({
        organizationId: owner.orgId,
        workspaceId: owner.workspaceId,
        firstName: `C${i}`,
        email: `c${i}-${runId}@neqtra-test.com`,
      })),
    });
    await prisma.auditLog.create({
      data: { organizationId: owner.orgId, action: 'ADMIN_NOTE_ADDED', resource: 'Organization', details: {} },
    });
    const url = `/api/v1/organizations/${owner.orgId}`;
    const asAgent = { ...as(owner), Authorization: `Bearer ${agent.token}` };
    await request(app).get(`${url}/activity`).set(asAgent).expect(403);
    await request(app).get(`${url}/export`).set(asAgent).expect(403);

    const res = await request(app).get(`${url}/export`).set(as(owner)).expect(200);
    const data = JSON.parse(res.text);
    expect(data.organization.id).toBe(owner.orgId);
    expect(new Set(data.contacts.map((c: { id: string }) => c.id)).size).toBe(1201);
    expect(data.members).toHaveLength(2);
    expect(res.text).not.toMatch(/passwordHash|twoFactorSecret|manageToken|encrypted/i);

    const csv = await request(app).get('/api/v1/contacts/export').set(as(owner)).expect(200);
    expect(new Set(csv.text.split('\n')).size).toBe(1202);

    const activity = await request(app).get(`${url}/activity`).set(as(owner)).expect(200);
    const actions = activity.body.data.map((a: { action: string }) => a.action);
    expect(actions).toContain('ORGANIZATION_DATA_EXPORTED');
    expect(actions).not.toContain('ADMIN_NOTE_ADDED');
  }, 30_000);

  it('closes with the password and name, stops everything, and can be restored', async () => {
    const owner = await register('closer');
    const root = await register('restorer');
    await prisma.user.update({ where: { id: root.id }, data: { isPlatformAdmin: true, adminPermissions: ['*'] } });
    const close = (body: object) => request(app).post(`/api/v1/organizations/${owner.orgId}/close`).set(as(owner)).send(body);
    expect((await close({ password: 'wrong', name: `closer ${runId}` })).status).toBe(400);
    expect((await close({ password: PASSWORD, name: 'something else' })).status).toBe(409);
    expect((await close({ password: PASSWORD, name: `closer ${runId}` })).status).toBe(200);
    expect((await request(app).get('/api/v1/contacts').set(as(owner))).status).toBe(403);
    expect(await stoppedOrganizationIds()).toContain(owner.orgId);

    const closed = await request(app).get(`/api/v1/admin/organizations?status=CLOSED&search=closer%20${runId}`).set(as(root));
    expect(closed.body.data.map((t: { id: string }) => t.id)).toEqual([owner.orgId]);
    await request(app).post(`/api/v1/admin/tenants/${owner.orgId}/restore`).set(as(root)).expect(200);
    await request(app).get('/api/v1/contacts').set(as(owner)).expect(200);
  });

  it('sends nothing for a suspended customer', async () => {
    const p = await register('suspended');
    const contact = await prisma.contact.create({
      data: { organizationId: p.orgId, workspaceId: p.workspaceId, firstName: 'C', email: `sus-${runId}@neqtra-test.com` },
    });
    await prisma.organization.update({ where: { id: p.orgId }, data: { status: 'SUSPENDED' } });
    const result = await sendThroughOutbox({
      organizationId: p.orgId,
      workspaceId: p.workspaceId,
      idempotencyScope: ORG_SCOPE,
      idempotencyKey: `sus-${runId}`,
      source: 'MANUAL',
      contactId: contact.id,
      channel: 'email',
      recipientAddress: contact.email!,
      bodyText: 'Hello',
    });
    expect(result).toMatchObject({ outcome: 'BLOCKED', blocked: 'BLOCKED_ORG_STOPPED' });
  });

  it('refuses API keys with made-up permissions and lets them expire', async () => {
    const p = await register('keys');
    const create = (body: object) => request(app).post('/api/v1/api-keys').set(as(p)).send(body);
    expect((await create({ name: 'bad', scopes: ['leads:everything'] })).status).toBe(400);
    const key = await create({ name: 'short', scopes: ['leads:read'], expiresInDays: 1 });
    expect(key.status).toBe(201);
    const use = () => request(app).get('/api/external/v1/leads').set('X-API-Key', key.body.data.plaintextKey);
    expect((await use()).status).toBe(200);
    await prisma.aPIKey.updateMany({ where: { organizationId: p.orgId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await use()).status).toBe(401);
  });
});

describe('deleting a customer', () => {
  it('knows every table that the database does not empty by itself', async () => {
    const rows = await prisma.$queryRaw<{ name: string }[]>`
      WITH RECURSIVE reach AS (
        SELECT '"Organization"'::regclass::oid AS o
        UNION SELECT conrelid FROM pg_constraint JOIN reach ON confrelid = o WHERE contype = 'f' AND confdeltype = 'c'
      )
      SELECT r.relname::text AS name FROM pg_class r
      JOIN pg_attribute a ON a.attrelid = r.oid AND a.attname = 'organizationId'
      WHERE r.relkind = 'r' AND r.relnamespace = 'public'::regnamespace AND r.oid NOT IN (SELECT o FROM reach)`;
    expect(rows.map((r) => r.name).sort()).toEqual([...LEFT_BEHIND, ...KEPT].sort());
  });

  it('erases recordings first, and deletes nothing while a file is still there', async () => {
    const p = await register('erased');
    const root = await register('eraser');
    await prisma.user.update({ where: { id: root.id }, data: { isPlatformAdmin: true, adminPermissions: ['*'] } });
    const ids = { organizationId: p.orgId, workspaceId: p.workspaceId };
    const call = await prisma.callSession.create({
      data: { ...ids, direction: 'OUTBOUND', fromNumber: '+14155550100', toNumber: '+14155550101', idempotencyKey: `erase-${runId}` },
    });
    const recording = { ...ids, callSessionId: call.id, storageBucket: 'bucket' };
    await prisma.callRecording.create({ data: { ...recording, storageKey: `org/${p.orgId}/a.wav` } });
    vi.stubEnv('RECORDINGS_S3_ENDPOINT', 'https://storage.test');
    vi.stubEnv('RECORDINGS_S3_ACCESS_KEY', 'key');
    vi.stubEnv('RECORDINGS_S3_SECRET_KEY', 'secret');

    const storage = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', storage);
    const remove = () => request(app).delete(`/api/v1/admin/organizations/${p.orgId}`).set(as(root));
    expect((await remove()).status).toBe(502);
    expect(await prisma.organization.count({ where: { id: p.orgId } })).toBe(1);

    storage.mockResolvedValue(new Response(null, { status: 204 }));
    expect((await remove()).status).toBe(200);
    expect(storage.mock.lastCall![0]).toContain(`https://storage.test/bucket/org/${p.orgId}/a.wav?`);
    expect(storage.mock.lastCall![1].method).toBe('DELETE');
    expect(await prisma.callSession.count({ where: { organizationId: p.orgId } })).toBe(0);
  });

  it('erases recordings whose time is over and leaves the others', async () => {
    const p = await register('retention');
    const ids = { organizationId: p.orgId, workspaceId: p.workspaceId };
    const call = await prisma.callSession.create({
      data: { ...ids, direction: 'OUTBOUND', fromNumber: '+14155550100', toNumber: '+14155550101', idempotencyKey: `retain-${runId}` },
    });
    const day = 86_400_000;
    for (const [name, retentionUntil] of [['old', new Date(Date.now() - day)], ['new', new Date(Date.now() + day)]] as const) {
      await prisma.callRecording.create({
        data: { ...ids, callSessionId: call.id, storageBucket: 'bucket', storageKey: `${p.orgId}/${name}.wav`, retentionUntil },
      });
    }
    vi.stubEnv('RECORDINGS_S3_ACCESS_KEY', 'key');
    vi.stubEnv('RECORDINGS_S3_SECRET_KEY', 'secret');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await eraseRecordings();
    const left = await prisma.callRecording.findMany({ where: { organizationId: p.orgId } });
    expect(left.map((r) => r.storageKey)).toEqual([`${p.orgId}/new.wav`]);
  });
});

describe('yearly plans', () => {
  it('turns on for a year and refills the credits every month', async () => {
    const p = await register('yearly');
    const plan = await prisma.plan.findFirstOrThrow({ where: { yearlyPriceCents: { gt: 0 }, isActive: true, monthlyPriceCents: { gt: 0 } } });
    const secret = `whsec_${runId}`;
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret);
    const end = Math.floor(Date.now() / 1000) + 365 * 86_400;
    const payload = JSON.stringify({
      id: `evt_${runId}`,
      object: 'event',
      type: 'invoice.paid',
      data: {
        object: {
          id: `in_${runId}`,
          customer: `cus_${runId}`,
          subscription: `sub_${runId}`,
          amount_paid: plan.yearlyPriceCents,
          currency: plan.currency.toLowerCase(),
          lines: { data: [{ period: { end } }] },
          subscription_details: { metadata: { organizationId: p.orgId, planCode: plan.code, interval: 'YEAR' } },
        },
      },
    });
    const signature = new Stripe('sk_test_x').webhooks.generateTestHeaderString({ payload, secret });
    const res = await request(app)
      .post('/api/v1/billing/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature)
      .send(payload);
    expect(res.status).toBe(201);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: p.orgId } });
    expect(sub).toMatchObject({ status: 'ACTIVE', billingInterval: 'YEAR', planId: plan.id });
    expect(sub.creditsRemaining).toBe(plan.monthlyAiCredits);

    await prisma.subscription.update({ where: { id: sub.id }, data: { creditsRemaining: 1 } });
    await renewYearlyPlanCredits();
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).creditsRemaining).toBe(1);
    await renewYearlyPlanCredits(new Date(Date.now() + 31 * 86_400_000));
    const refilled = await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(refilled.creditsRemaining).toBe(plan.monthlyAiCredits);
    expect(refilled.creditsRenewAt!.getTime()).toBeGreaterThan(Date.now() + 31 * 86_400_000);
  });
});

describe('calling rules', () => {
  it('keeps the phone rules on the server', async () => {
    const p = await register('dialer');
    const call = (method: 'post' | 'patch', path: string, body: object) =>
      request(app)[method](`/api/v1/dialer${path}`).set(as(p)).send(body);

    const added = await call('post', '/numbers', {
      e164Number: '+14155550123',
      friendlyName: 'Mine',
      countryCode: 'US',
      verifiedCallerId: true,
    });
    expect(added.status).toBe(201);
    const number = await prisma.phoneNumber.findFirstOrThrow({ where: { organizationId: p.orgId } });
    expect(number.verifiedCallerId).toBe(false);
    await call('patch', `/numbers/${number.id}`, { verifiedCallerId: true });
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: number.id } })).verifiedCallerId).toBe(false);

    const refused = await call('post', '/calls/any-channel/transfer', { targetEndpoint: 'PJSIP/+19005550100@trunk' });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
  });

  it('knows the country of a number, and toll-free ones by their calling code', () => {
    expect(isCountryAllowed('+14155552671', ['US'])).toBe(true);
    expect(isCountryAllowed('+442079460958', ['US'])).toBe(false);
    expect(isCountryAllowed('+18005550199', ['US'])).toBe(true);
    expect(isCountryAllowed('nonsense', ['US'])).toBe(false);
  });

  it('does not let customers verify their own caller ID; an admin does', async () => {
    const p = await register('caller');
    const root = await register('phoneadmin');
    await prisma.user.update({ where: { id: root.id }, data: { isPlatformAdmin: true, adminPermissions: ['*'] } });
    const number = await prisma.phoneNumber.create({
      data: {
        organizationId: p.orgId,
        workspaceId: p.workspaceId,
        e164Number: `+1415555${Math.floor(1000 + Math.random() * 9000)}`,
        friendlyName: 'Main line',
        status: 'ACTIVE',
        outboundEnabled: true,
      },
    });
    await request(app).patch(`/api/v1/admin/telephony/numbers/${number.id}`).set(as(p)).send({ verified: true }).expect(403);
    await request(app).patch(`/api/v1/admin/telephony/numbers/${number.id}`).set(as(root)).send({ verified: true }).expect(200);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: number.id } })).verifiedCallerId).toBe(true);
  });
});
