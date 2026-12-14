import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';

// Short SSE revalidation interval so the stream-closing test runs fast (read at module load).
process.env.REALTIME_REVALIDATE_MS = '1000'; // server clamps to a 1 s minimum
const { createApp } = await import('./app.js');

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];

interface Account {
  id: string;
  email: string;
  token: string;
  orgId: string;
  wsId: string;
}

async function register(label: string): Promise<Account> {
  const email = `sec-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PASSWORD,
    fullName: `Sec ${label}`,
    organizationName: `Sec ${label} Org ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  return { id: res.body.data.user.id, email, token: res.body.data.accessToken, orgId: org.id, wsId: org.workspaces[0].id };
}

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body.data.accessToken;
}

async function promote(acct: Account, adminPermissions: string[]): Promise<string> {
  await prisma.user.update({ where: { id: acct.id }, data: { isPlatformAdmin: true, adminPermissions } });
  return login(acct.email);
}

const tenantGet = (token: string, path: string, orgId: string) =>
  request(app).get(path).set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);

async function impersonate(adminToken: string, organizationId: string) {
  const res = await request(app)
    .post('/api/v1/admin/support/impersonate')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ organizationId, reason: 'Security regression test support session' });
  expect(res.status).toBe(201);
  return { token: res.body.data.accessToken as string, sessionId: res.body.data.sessionId as string };
}

describe('Super Admin security remediation (Stage 1)', () => {
  let ownerA: Account; // customer, owner of org A, VIEWER member of org B
  let ownerB: Account; // customer, owner of org B
  let fullAdmin: Account;
  let supportAdmin: Account;
  let usersAdmin: Account; // scoped admin: users read/manage only
  let fullAdminToken = '';
  let supportAdminToken = '';
  let usersAdminToken = '';
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    [ownerA, ownerB, fullAdmin, supportAdmin, usersAdmin] = await Promise.all([
      register('owner-a'),
      register('owner-b'),
      register('full-admin'),
      register('support-admin'),
      register('users-admin'),
    ]);
    // Target user belongs to two orgs, so the impersonation org lock is what blocks org B (not membership).
    await prisma.organizationMember.create({
      data: { organizationId: ownerB.orgId, userId: ownerA.id, role: 'VIEWER' },
    });
    fullAdminToken = await promote(fullAdmin, ['*']);
    supportAdminToken = await promote(supportAdmin, ['admin:support:read']);
    usersAdminToken = await promote(usersAdmin, ['admin:users:read', 'admin:users:manage']);

    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('A: a Super Admin with no membership cannot use customer APIs via X-Organization-Id', async () => {
    expect((await tenantGet(fullAdminToken, '/api/v1/leads', ownerA.orgId)).status).toBe(403);
    expect((await tenantGet(fullAdminToken, '/api/v1/billing/subscription', ownerA.orgId)).status).toBe(403);
    // Non-existent org id is rejected too (previously admins passed without any org lookup).
    expect((await tenantGet(fullAdminToken, '/api/v1/leads', crypto.randomUUID())).status).toBe(403);
    // Organizations router (own membership checks) no longer has an admin fallback.
    const org = await request(app)
      .get(`/api/v1/organizations/${ownerA.orgId}/members`)
      .set('Authorization', `Bearer ${fullAdminToken}`);
    expect(org.status).toBe(403);
    const patch = await request(app)
      .patch(`/api/v1/organizations/${ownerA.orgId}`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .send({ name: 'Hijacked' });
    expect(patch.status).toBe(403);
  });

  it('B: a support-only Super Admin cannot reach billing, API keys, integrations, inbox, AI or workflows', async () => {
    for (const path of [
      '/api/v1/billing/subscription',
      '/api/v1/api-keys',
      '/api/v1/integrations',
      '/api/v1/conversations',
      '/api/v1/ai/agents',
      '/api/v1/workflows/executions',
    ]) {
      const res = await tenantGet(supportAdminToken, path, ownerA.orgId);
      expect(res.status, path).toBe(403);
    }
    const key = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${supportAdminToken}`)
      .set('X-Organization-Id', ownerA.orgId)
      .send({ name: 'backdoor' });
    expect(key.status).toBe(403);
  });

  it('C: an active impersonation session works only in its designated org, and its writes are audited to the admin', async () => {
    const imp = await impersonate(fullAdminToken, ownerA.orgId);
    expect((await tenantGet(imp.token, '/api/v1/leads', ownerA.orgId)).status).toBe(200);

    // Lead created by the customer; the impersonating admin makes an allowed support edit.
    const created = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .set('X-Organization-Id', ownerA.orgId)
      .set('X-Workspace-Id', ownerA.wsId)
      .send({ firstName: 'Imp', email: `imp-${runId}@example.com` });
    expect(created.status).toBe(201);
    const lead = await request(app)
      .patch(`/api/v1/leads/${created.body.data.id}`)
      .set('Authorization', `Bearer ${imp.token}`)
      .set('X-Organization-Id', ownerA.orgId)
      .set('X-Workspace-Id', ownerA.wsId)
      .send({ company: 'Support Fix Ltd' });
    expect(lead.status).toBe(200);

    await new Promise((r) => setTimeout(r, 100)); // audit row is written on response finish
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'ADMIN_IMPERSONATION_REQUEST', resourceId: imp.sessionId },
    });
    expect(audit?.userId).toBe(fullAdmin.id);
    expect(audit?.organizationId).toBe(ownerA.orgId);
  });

  it('D: an impersonation session cannot reach another org, even one the target user belongs to', async () => {
    const imp = await impersonate(fullAdminToken, ownerA.orgId);
    expect((await tenantGet(ownerA.token, '/api/v1/leads', ownerB.orgId)).status).toBe(200); // target's own access
    expect((await tenantGet(imp.token, '/api/v1/leads', ownerB.orgId)).status).toBe(403);
    const other = await request(app)
      .get(`/api/v1/organizations/${ownerB.orgId}`)
      .set('Authorization', `Bearer ${imp.token}`);
    expect(other.status).toBe(403);
    const list = await request(app).get('/api/v1/organizations').set('Authorization', `Bearer ${imp.token}`);
    expect(list.body.data.map((o: { id: string }) => o.id)).toEqual([ownerA.orgId]);
  });

  it('E: ended or expired impersonation sessions are rejected', async () => {
    const ended = await impersonate(fullAdminToken, ownerA.orgId);
    await request(app)
      .post(`/api/v1/admin/support/impersonate/${ended.sessionId}/end`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .expect(200);
    expect((await tenantGet(ended.token, '/api/v1/leads', ownerA.orgId)).status).toBe(401);

    const expired = await impersonate(fullAdminToken, ownerA.orgId);
    await prisma.impersonationSession.update({
      where: { id: expired.sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await tenantGet(expired.token, '/api/v1/leads', ownerA.orgId)).status).toBe(401);
  });

  it('F: disabled users and revoked sessions cannot access tenant APIs', async () => {
    const victim = await register('revoked');
    expect((await tenantGet(victim.token, '/api/v1/leads', victim.orgId)).status).toBe(200);

    await request(app)
      .post(`/api/v1/admin/users/${victim.id}/revoke-sessions`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .expect(200);
    expect((await tenantGet(victim.token, '/api/v1/leads', victim.orgId)).status).toBe(401);

    // Logging in again right away works: revocation compares millisecond issue times.
    const fresh = await login(victim.email);
    expect((await tenantGet(fresh, '/api/v1/leads', victim.orgId)).status).toBe(200);

    await request(app)
      .patch(`/api/v1/admin/users/${victim.id}`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .send({ disabled: true })
      .expect(200);
    expect((await tenantGet(fresh, '/api/v1/leads', victim.orgId)).status).toBe(401);
  });

  it('G: admins cannot self-escalate or grant permissions they do not hold', async () => {
    const patchUser = (token: string, id: string, body: object) =>
      request(app).patch(`/api/v1/admin/users/${id}`).set('Authorization', `Bearer ${token}`).send(body);

    expect((await patchUser(usersAdminToken, usersAdmin.id, { adminPermissions: ['*'] })).status).toBe(403);
    expect((await patchUser(usersAdminToken, usersAdmin.id, { adminPermissions: ['admin:billing:manage'] })).status).toBe(403);
    expect((await patchUser(fullAdminToken, fullAdmin.id, { adminPermissions: ['admin:*'] })).status).toBe(403);

    for (const perm of ['*', 'admin:*', 'admin:billing:*', 'admin:billing:manage']) {
      const res = await patchUser(usersAdminToken, supportAdmin.id, { adminPermissions: [perm] });
      expect(res.status, perm).toBe(403);
    }
    expect((await patchUser(usersAdminToken, supportAdmin.id, { adminPermissions: ['admin:bogus'] })).status).toBe(400);
    // Scoped admin cannot touch a more privileged admin (e.g. disable or demote the full admin).
    expect((await patchUser(usersAdminToken, fullAdmin.id, { disabled: true })).status).toBe(403);

    // supportAdmin holds admin:support:read, which usersAdmin lacks, so usersAdmin cannot edit them at all.
    expect((await patchUser(usersAdminToken, supportAdmin.id, { adminPermissions: [] })).status).toBe(403);
    // Promoting an account with a permission the actor holds still works.
    const recruit = await register('recruit');
    const ok = await patchUser(usersAdminToken, recruit.id, {
      isPlatformAdmin: true,
      adminPermissions: ['admin:users:read'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.adminPermissions).toEqual(['admin:users:read']);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: usersAdmin.id } });
    expect(stored.adminPermissions).toEqual(['admin:users:read', 'admin:users:manage']);
  });

  it('H: new accounts and newly promoted admins get no admin permissions by default', async () => {
    const fresh = await register('fresh');
    const row = await prisma.user.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(row.adminPermissions).toEqual([]);

    await request(app)
      .patch(`/api/v1/admin/users/${fresh.id}`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .send({ isPlatformAdmin: true })
      .expect(200);
    const promoted = await prisma.user.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(promoted.isPlatformAdmin).toBe(true);
    expect(promoted.adminPermissions).toEqual([]);
    const token = await login(fresh.email);
    expect((await request(app).get('/api/v1/admin/overview').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });

  it('I: admins cannot give themselves (or other admins) standing tenant membership', async () => {
    const grant = (token: string, userId: string, organizationId: string) =>
      request(app)
        .post(`/api/v1/admin/users/${userId}/memberships`)
        .set('Authorization', `Bearer ${token}`)
        .send({ organizationId, role: 'ORG_OWNER' });

    expect((await grant(fullAdminToken, fullAdmin.id, ownerA.orgId)).status).toBe(403);
    expect((await grant(fullAdminToken, supportAdmin.id, ownerA.orgId)).status).toBe(403);
    // Stage 1.1 (F1): no admin-console grants into an existing customer org, for any account.
    const blocked = await grant(fullAdminToken, ownerB.id, ownerA.orgId);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ADMIN_MEMBERSHIP_GRANT_BLOCKED');

    // Creating a tenant with no customer owner would make the admin its owner.
    const tenant = await request(app)
      .post('/api/v1/admin/tenants')
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .send({ name: `Admin Owned ${runId}` });
    expect(tenant.status).toBe(400);

    // An impersonating admin cannot mint an invitation to their own email for later acceptance.
    const imp = await impersonate(fullAdminToken, ownerA.orgId);
    const invite = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${imp.token}`)
      .set('X-Organization-Id', ownerA.orgId)
      .send({ email: fullAdmin.email, role: 'ORG_OWNER' });
    expect(invite.status).toBe(403);
  });

  describe('J: realtime SSE follows the same rules', () => {
    const open = (token: string, orgId: string, signal?: AbortSignal) =>
      fetch(`${baseUrl}/api/v1/events/stream?token=${encodeURIComponent(token)}&organizationId=${orgId}`, { signal });

    it('rejects admins without membership, cross-org impersonation, and ended sessions', async () => {
      expect((await open(fullAdminToken, ownerA.orgId)).status).toBe(403);
      const imp = await impersonate(fullAdminToken, ownerA.orgId);
      expect((await open(imp.token, ownerB.orgId)).status).toBe(403);

      const ctl = new AbortController();
      const ok = await open(imp.token, ownerA.orgId, ctl.signal);
      expect(ok.status).toBe(200);
      ctl.abort();

      await request(app)
        .post(`/api/v1/admin/support/impersonate/${imp.sessionId}/end`)
        .set('Authorization', `Bearer ${fullAdminToken}`)
        .expect(200);
      expect((await open(imp.token, ownerA.orgId)).status).toBe(401);
    });

    it('closes an open stream once the impersonation session is ended', async () => {
      const imp = await impersonate(fullAdminToken, ownerA.orgId);
      const res = await open(imp.token, ownerA.orgId);
      expect(res.status).toBe(200);

      await request(app)
        .post(`/api/v1/admin/support/impersonate/${imp.sessionId}/end`)
        .set('Authorization', `Bearer ${fullAdminToken}`)
        .expect(200);

      // Reading to EOF proves the server closed the stream; the last event says why.
      const body = await Promise.race([
        res.text(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('stream not closed')), 3000)),
      ]);
      expect(body).toContain('event: unauthorized');
    });
  });

  it('K: legitimate customer membership and permissions keep working', async () => {
    expect((await tenantGet(ownerA.token, '/api/v1/leads', ownerA.orgId)).status).toBe(200);
    expect((await tenantGet(ownerA.token, '/api/v1/billing/subscription', ownerA.orgId)).status).toBe(200);
    const org = await request(app)
      .get(`/api/v1/organizations/${ownerA.orgId}`)
      .set('Authorization', `Bearer ${ownerA.token}`);
    expect(org.status).toBe(200);
    const key = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .set('X-Organization-Id', ownerA.orgId)
      .send({ name: 'legit key' });
    expect(key.status).toBe(201);
    // VIEWER role in org B is still bounded by its role permissions.
    const viewerWrite = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .set('X-Organization-Id', ownerB.orgId)
      .send({ name: 'viewer key' });
    expect(viewerWrite.status).toBe(403);
    // A real member who is also a platform admin keeps normal tenant access to their own org.
    expect((await tenantGet(fullAdminToken, '/api/v1/leads', fullAdmin.orgId)).status).toBe(200);
  });
});
