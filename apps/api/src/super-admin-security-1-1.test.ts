import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';

process.env.REALTIME_REVALIDATE_MS = '1000';
const { createApp } = await import('./app.js');
const { signAccessToken } = await import('./lib/jwt.js');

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

let seq = 0;
async function register(label: string): Promise<Account> {
  const email = `s11-${label}-${++seq}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PASSWORD,
    fullName: `S11 ${label}`,
    organizationName: `S11 ${label} Org ${runId}`,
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

async function makeAdmin(label: string, adminPermissions: string[]): Promise<Account> {
  const acct = await register(label);
  await prisma.user.update({ where: { id: acct.id }, data: { isPlatformAdmin: true, adminPermissions } });
  return { ...acct, token: await login(acct.email) };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const tenant = (token: string, orgId: string) => ({ ...auth(token), 'X-Organization-Id': orgId });

async function impersonate(adminToken: string, organizationId: string) {
  const res = await request(app)
    .post('/api/v1/admin/support/impersonate')
    .set(auth(adminToken))
    .send({ organizationId, reason: 'Stage 1.1 regression support session' });
  expect(res.status).toBe(201);
  return { token: res.body.data.accessToken as string, sessionId: res.body.data.sessionId as string };
}

describe('Stage 1.1 security gap remediation', () => {
  let owner: Account; // customer owner of org A
  let other: Account; // customer owner of org B
  let full: Account; // '*' admin
  let usersAdmin: Account; // admin:users:read + admin:users:manage
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    [owner, other] = await Promise.all([register('owner'), register('other')]);
    full = await makeAdmin('full', ['*']);
    usersAdmin = await makeAdmin('users', ['admin:users:read', 'admin:users:manage']);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  describe('F1: no standing customer membership through secondary accounts', () => {
    const grant = (userId: string, organizationId: string, role: string) =>
      request(app).post(`/api/v1/admin/users/${userId}/memberships`).set(auth(full.token)).send({ organizationId, role });

    it('blocks granting an admin-controlled ordinary account membership in a customer org', async () => {
      const puppet = await register('puppet'); // ordinary self-registered account
      const res = await grant(puppet.id, owner.orgId, 'ORG_OWNER');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ADMIN_MEMBERSHIP_GRANT_BLOCKED');
      expect((await request(app).get('/api/v1/leads').set(tenant(puppet.token, owner.orgId))).status).toBe(403);
    });

    it('blocks raising an existing member role, allows lowering it, and protects the last owner', async () => {
      const member = await register('member');
      await prisma.organizationMember.create({
        data: { organizationId: owner.orgId, userId: member.id, role: 'SALES_REP' },
      });
      const up = await grant(member.id, owner.orgId, 'ORG_OWNER');
      expect(up.status).toBe(403);
      expect(up.body.error.code).toBe('ADMIN_ROLE_ESCALATION_BLOCKED');
      expect((await grant(member.id, owner.orgId, 'VIEWER')).status).toBe(201);

      expect((await grant(owner.id, owner.orgId, 'VIEWER')).status).toBe(400);
      const remove = await request(app)
        .delete(`/api/v1/admin/users/${owner.id}/memberships/${owner.orgId}`)
        .set(auth(full.token));
      expect(remove.status).toBe(400);
      expect(remove.body.error.code).toBe('LAST_ORG_OWNER_PROTECTED');
    });

    it('keeps legitimate onboarding: admin-created tenant with a customer owner, and memberless-org bootstrap', async () => {
      const newOwner = await register('onboard');
      const created = await request(app)
        .post('/api/v1/admin/tenants')
        .set(auth(full.token))
        .send({ name: `Onboarded ${runId}`, ownerEmail: newOwner.email });
      expect(created.status).toBe(201);
      const orgId = created.body.data.organization?.id ?? created.body.data.id;
      createdOrgIds.push(orgId);
      expect((await request(app).get('/api/v1/leads').set(tenant(newOwner.token, orgId))).status).toBe(200);

      const empty = await prisma.organization.create({
        data: { name: `Empty ${runId}`, slug: `empty-${runId}`, status: 'ACTIVE' },
      });
      createdOrgIds.push(empty.id);
      // Stage 1.3A (N3): the empty-org bootstrap was removed; it could be reached by emptying an org.
      expect((await grant(newOwner.id, empty.id, 'ORG_OWNER')).status).toBe(403);
    });
  });

  describe('F2: dormant permissions cannot be activated by promotion', () => {
    const patch = (token: string, id: string, body: object) =>
      request(app).patch(`/api/v1/admin/users/${id}`).set(auth(token)).send(body);

    it('refuses to store admin permissions on a non-admin', async () => {
      const target = await register('dormant-set');
      const res = await patch(full.token, target.id, { adminPermissions: ['admin:users:read'] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ADMIN_PERMISSIONS_REQUIRE_ADMIN');
    });

    it('exploit: a scoped admin promoting an account with stored "*" does not activate it', async () => {
      const target = await register('dormant-star');
      // Pre-existing dormant data (e.g. rows written before this fix).
      await prisma.user.update({ where: { id: target.id }, data: { adminPermissions: ['*'] } });

      const res = await patch(usersAdmin.token, target.id, { isPlatformAdmin: true });
      expect(res.status).toBe(200);
      expect(res.body.data.adminPermissions).toEqual([]);

      const token = await login(target.email);
      expect((await request(app).get('/api/v1/admin/users').set(auth(token))).status).toBe(403);
      expect((await request(app).get('/api/v1/admin/overview').set(auth(token))).status).toBe(403);
    });

    it('promotion grants exactly the requested permissions, and only those the actor holds', async () => {
      const a = await register('promo-ok');
      const ok = await patch(usersAdmin.token, a.id, { isPlatformAdmin: true, adminPermissions: ['admin:users:read'] });
      expect(ok.status).toBe(200);
      expect(ok.body.data.adminPermissions).toEqual(['admin:users:read']);

      const b = await register('promo-star');
      expect((await patch(usersAdmin.token, b.id, { isPlatformAdmin: true, adminPermissions: ['*'] })).status).toBe(403);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: b.id } })).isPlatformAdmin).toBe(false);
    });
  });

  describe('F3: impersonation depends on the initiating admin', () => {
    const leads = (token: string) => request(app).get('/api/v1/leads').set(tenant(token, owner.orgId));

    it('baseline: a live session works', async () => {
      const admin = await makeAdmin('imp-live', ['admin:impersonate']);
      const imp = await impersonate(admin.token, owner.orgId);
      expect((await leads(imp.token)).status).toBe(200);
    });

    it('demoting the admin ends their sessions immediately', async () => {
      const admin = await makeAdmin('imp-demote', ['admin:impersonate']);
      const imp = await impersonate(admin.token, owner.orgId);
      await request(app).patch(`/api/v1/admin/users/${admin.id}`).set(auth(full.token)).send({ isPlatformAdmin: false }).expect(200);
      expect((await leads(imp.token)).status).toBe(401);
    });

    it('removing admin:impersonate ends their sessions immediately', async () => {
      const admin = await makeAdmin('imp-perm', ['admin:impersonate', 'admin:support:read']);
      const imp = await impersonate(admin.token, owner.orgId);
      await request(app)
        .patch(`/api/v1/admin/users/${admin.id}`)
        .set(auth(full.token))
        .send({ adminPermissions: ['admin:support:read'] })
        .expect(200);
      expect((await leads(imp.token)).status).toBe(401);
    });

    it('disabling the admin ends their sessions immediately', async () => {
      const admin = await makeAdmin('imp-disable', ['admin:impersonate']);
      const imp = await impersonate(admin.token, owner.orgId);
      await request(app).patch(`/api/v1/admin/users/${admin.id}`).set(auth(full.token)).send({ disabled: true }).expect(200);
      expect((await leads(imp.token)).status).toBe(401);
    });

    it('deleting the admin ends their sessions immediately', async () => {
      const admin = await makeAdmin('imp-delete', ['admin:impersonate']);
      const imp = await impersonate(admin.token, owner.orgId);
      await prisma.user.delete({ where: { id: admin.id } });
      expect((await leads(imp.token)).status).toBe(401);
    });

    it('revoking the admin sessions ends sessions started before, not ones started after', async () => {
      const admin = await makeAdmin('imp-revoke', ['admin:impersonate']);
      const before = await impersonate(admin.token, owner.orgId);
      await request(app).post(`/api/v1/admin/users/${admin.id}/revoke-sessions`).set(auth(full.token)).expect(200);
      expect((await leads(before.token)).status).toBe(401);

      const after = await impersonate(await login(admin.email), owner.orgId);
      expect((await leads(after.token)).status).toBe(200);
    });
  });

  describe('F4: deny-by-default writes during impersonation', () => {
    it('allows reads and listed support edits, blocks high-risk writes and exports, and audits both', async () => {
      const created = await request(app)
        .post('/api/v1/leads')
        .set(tenant(owner.token, owner.orgId))
        .set('X-Workspace-Id', owner.wsId)
        .send({ firstName: 'Policy', email: `policy-${runId}@example.com` });
      expect(created.status).toBe(201);
      const leadId = created.body.data.id;

      const imp = await impersonate(full.token, owner.orgId);
      const h = tenant(imp.token, owner.orgId);
      expect((await request(app).get('/api/v1/leads').set(h)).status).toBe(200);
      expect((await request(app).patch(`/api/v1/leads/${leadId}`).set(h).send({ company: 'Fixed' })).status).toBe(200);

      const blocked: Array<[string, string]> = [
        ['post', '/api/v1/webhooks'],
        ['post', '/api/v1/ai/providers'],
        ['patch', `/api/v1/ai/providers/${crypto.randomUUID()}`],
        ['post', '/api/v1/integrations/smartlead/connect'],
        ['post', `/api/v1/integrations/${crypto.randomUUID()}/rotate-credentials`],
        ['post', '/api/v1/workflows'],
        ['patch', `/api/v1/workflows/${crypto.randomUUID()}`],
        ['post', '/api/v1/organizations'],
        ['post', '/api/v1/team/invitations/accept'],
        ['post', '/api/v1/team/invitations'],
        ['delete', `/api/v1/team/members/${crypto.randomUUID()}`],
        ['post', '/api/v1/api-keys'],
        ['post', '/api/v1/billing/cancel'],
        ['post', `/api/v1/conversations/${crypto.randomUUID()}/messages`],
        ['post', '/api/v1/leads'],
        ['get', '/api/v1/leads/export'],
        ['get', '/api/v1/contacts/export'],
      ];
      for (const [method, path] of blocked) {
        const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method](path).set(h).send({});
        expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
      }

      await new Promise((r) => setTimeout(r, 150));
      const rows = await prisma.auditLog.findMany({
        where: { action: 'ADMIN_IMPERSONATION_REQUEST', resourceId: imp.sessionId },
      });
      expect(rows.every((r) => r.userId === full.id && r.organizationId === owner.orgId)).toBe(true);
      const details = rows.map((r) => r.details as { path: string; blockedByPolicy: boolean; statusCode: number });
      expect(details.find((d) => d.path === `/api/v1/leads/${leadId}`)).toMatchObject({ blockedByPolicy: false, statusCode: 200 });
      expect(details.find((d) => d.path === '/api/v1/webhooks')).toMatchObject({ blockedByPolicy: true, statusCode: 403 });
      expect(details.find((d) => d.path === '/api/v1/leads/export')).toMatchObject({ blockedByPolicy: true });
    });
  });

  describe('F5: /auth/runtime follows tenant scope rules', () => {
    const runtimeOrg = async (token: string, orgId: string) => {
      const res = await request(app).get('/api/v1/auth/runtime').set(tenant(token, orgId));
      expect(res.status).toBe(200);
      return res.body.data.organization as { id: string } | null;
    };

    it('returns org details only to members and to impersonation of that org', async () => {
      const support = await makeAdmin('rt-support', ['admin:support:read']);
      const scoped = await makeAdmin('rt-scoped', ['admin:orgs:read', 'admin:billing:read']);
      expect(await runtimeOrg(support.token, owner.orgId)).toBeNull();
      expect(await runtimeOrg(scoped.token, owner.orgId)).toBeNull();
      expect(await runtimeOrg(full.token, owner.orgId)).toBeNull();

      const imp = await impersonate(full.token, owner.orgId);
      expect((await runtimeOrg(imp.token, owner.orgId))?.id).toBe(owner.orgId);
      await prisma.organizationMember.create({ data: { organizationId: other.orgId, userId: owner.id, role: 'VIEWER' } });
      expect(await runtimeOrg(imp.token, other.orgId)).toBeNull();

      expect((await runtimeOrg(owner.token, owner.orgId))?.id).toBe(owner.orgId);
      expect((await runtimeOrg(owner.token, other.orgId))?.id).toBe(other.orgId); // real VIEWER membership
    });
  });

  describe('F7: session endpoints respect admin scope and really revoke', () => {
    it('a scoped admin cannot revoke or "recover" a more privileged admin', async () => {
      for (const action of ['revoke-sessions', 'recover']) {
        const res = await request(app).post(`/api/v1/admin/users/${full.id}/${action}`).set(auth(usersAdmin.token));
        expect(res.status, action).toBe(403);
      }
      expect((await request(app).get('/api/v1/admin/overview').set(auth(full.token))).status).toBe(200);
    });

    it('"recover" kills live access tokens, not only refresh tokens', async () => {
      const victim = await register('recover');
      expect((await request(app).get('/api/v1/leads').set(tenant(victim.token, victim.orgId))).status).toBe(200);
      await request(app).post(`/api/v1/admin/users/${victim.id}/recover`).set(auth(full.token)).expect(200);
      expect((await request(app).get('/api/v1/leads').set(tenant(victim.token, victim.orgId))).status).toBe(401);
    });
  });

  describe('F8: realtime stream lifecycle', () => {
    const open = (token: string, orgId: string) =>
      fetch(`${baseUrl}/api/v1/events/stream?token=${encodeURIComponent(token)}&organizationId=${orgId}`);
    const readToEnd = (res: Response, ms: number) =>
      Promise.race([
        res.text(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('stream not closed')), ms)),
      ]);

    it('closes with reason access_revoked when the user sessions are revoked', async () => {
      const user = await register('sse-revoke');
      const res = await open(user.token, user.orgId);
      expect(res.status).toBe(200);
      await request(app).post(`/api/v1/admin/users/${user.id}/revoke-sessions`).set(auth(full.token)).expect(200);
      const body = await readToEnd(res, 4000);
      expect(body).toContain('event: unauthorized');
      expect(body).toContain('access_revoked');
    });

    it('closes with reason token_expired when the access token expires, so the client can refresh', async () => {
      const user = await register('sse-expiry');
      const short = signAccessToken({ sub: user.id, email: user.email, isPlatformAdmin: false }, { expiresIn: '2s' });
      const res = await open(short, user.orgId);
      expect(res.status).toBe(200);
      const body = await readToEnd(res, 5000);
      expect(body).toContain('token_expired');
    });

    it('rejects an invalid token without leaking a stream', async () => {
      expect((await open('not-a-token', owner.orgId)).status).toBe(401);
    });
  });

  describe('AGENCY_ADMIN cannot escalate within a tenant', () => {
    it('blocks self-promotion, inviting above own role, and acting on higher-ranked members', async () => {
      const agency = await register('agency');
      const member = await prisma.organizationMember.create({
        data: { organizationId: owner.orgId, userId: agency.id, role: 'AGENCY_ADMIN' },
      });
      const ownerMember = await prisma.organizationMember.findFirstOrThrow({
        where: { organizationId: owner.orgId, userId: owner.id },
      });
      const h = tenant(agency.token, owner.orgId);

      expect((await request(app).patch(`/api/v1/team/members/${member.id}`).set(h).send({ role: 'ORG_OWNER' })).status).toBe(403);
      expect((await request(app).post('/api/v1/team/invitations').set(h).send({ email: `x-${runId}@example.com`, role: 'ORG_OWNER' })).status).toBe(403);
      expect((await request(app).patch(`/api/v1/team/members/${ownerMember.id}`).set(h).send({ role: 'VIEWER' })).status).toBe(403);
      expect((await request(app).delete(`/api/v1/team/members/${ownerMember.id}`).set(h)).status).toBe(403);

      // Normal permissions unchanged: inviting at or below own rank works; owner can still promote.
      expect((await request(app).post('/api/v1/team/invitations').set(h).send({ email: `y-${runId}@example.com`, role: 'SALES_REP' })).status).toBe(201);
      const promote = await request(app)
        .patch(`/api/v1/team/members/${member.id}`)
        .set(tenant(owner.token, owner.orgId))
        .send({ role: 'ORG_OWNER' });
      expect(promote.status).toBe(200);
    });
  });
});
