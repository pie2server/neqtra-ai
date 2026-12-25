import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { acceptAnyKey } from './test-fetch.js';
import { encryptSecret } from '@neqtra/shared';

process.env.OLLAMA_ALLOW_PRIVATE_NETWORK = 'false'; // secure default for this file, even if a local .env enables it
const { createApp } = await import('./app.js');
const { env } = await import('./config/env.js');
const { isImpersonationRequestAllowed } = await import('./middleware/impersonation-policy.js');

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const orgIds: string[] = [];
const emails: string[] = [];

interface Account {
  id: string;
  email: string;
  token: string;
  orgId: string;
  wsId: string;
}

let seq = 0;
async function register(label: string): Promise<Account> {
  const email = `s13-${label}-${++seq}-${runId}@neqtra-test.com`;
  emails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PASSWORD,
    fullName: `S13 ${label}`,
    organizationName: `S13 ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  orgIds.push(org.id);
  return { id: res.body.data.user.id, email, token: res.body.data.accessToken, orgId: org.id, wsId: org.workspaces[0].id };
}

async function makeAdmin(label: string, adminPermissions: string[]): Promise<Account> {
  const acct = await register(label);
  await prisma.user.update({ where: { id: acct.id }, data: { isPlatformAdmin: true, adminPermissions } });
  const login = await request(app).post('/api/v1/auth/login').send({ email: acct.email, password: PASSWORD });
  return { ...acct, token: login.body.data.accessToken };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const tenant = (a: { token: string; orgId: string; wsId?: string }) => ({
  ...auth(a.token),
  'X-Organization-Id': a.orgId,
  ...(a.wsId ? { 'X-Workspace-Id': a.wsId } : {}),
});

describe('Stage 1.3A security remediation', () => {
  let owner: Account;
  let full: Account;

  beforeAll(async () => {
    owner = await register('owner');
    full = await makeAdmin('full', ['*']);
  });

  afterAll(async () => {
    for (const id of orgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    for (const email of emails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  describe('N1: impersonation export block is case/encoding-insensitive', () => {
    it('policy canonicalises case, slashes and percent-encoding; writes stay default-deny', () => {
      for (const p of ['/api/v1/leads/export', '/api/v1/LEADS/EXPORT', '/api/v1/Leads/Export/', '/api/v1//leads//export', '/api/v1/leads/%65xport', '/api/v1/CONTACTS/export', `/api/v1/Reports/${crypto.randomUUID()}/EXPORT`]) {
        expect(isImpersonationRequestAllowed('GET', p), p).toBe(false);
        expect(isImpersonationRequestAllowed('HEAD', p), p).toBe(false);
      }
      expect(isImpersonationRequestAllowed('GET', '/api/v1/leads')).toBe(true);
      expect(isImpersonationRequestAllowed('patch', '/api/v1/LEADS/abc')).toBe(true);
      expect(isImpersonationRequestAllowed('PATCH', '/api/v1/leads/abc%2Fnotes')).toBe(false);
      expect(isImpersonationRequestAllowed('POST', '/api/v1/WEBHOOKS')).toBe(false);
      expect(isImpersonationRequestAllowed('POST', '/api/v1/leads/%E0%A4%A')).toBe(false);
    });

    it('HTTP: upper, lower and mixed-case exports are blocked for leads, contacts and reports; support edits still work', async () => {
      const lead = await request(app)
        .post('/api/v1/leads')
        .set(tenant(owner))
        .send({ firstName: 'N1', email: `n1-${runId}@example.com` });
      expect(lead.status).toBe(201);

      const imp = await request(app)
        .post('/api/v1/admin/support/impersonate')
        .set(auth(full.token))
        .send({ organizationId: owner.orgId, reason: 'Stage 1.3A export policy check' });
      expect(imp.status).toBe(201);
      const h = tenant({ token: imp.body.data.accessToken, orgId: owner.orgId, wsId: owner.wsId });

      const reportId = crypto.randomUUID();
      const paths = [
        '/api/v1/leads/export', '/api/v1/LEADS/EXPORT', '/api/v1/Leads/Export',
        '/api/v1/contacts/export', '/api/v1/CONTACTS/EXPORT', '/api/v1/Contacts/eXport',
        `/api/v1/reports/${reportId}/export`, `/api/v1/REPORTS/${reportId}/EXPORT`, `/api/v1/Reports/${reportId}/Export`,
      ];
      for (const p of paths) {
        const res = await request(app).get(p).set(h);
        expect(res.status, p).toBe(403);
        expect(res.headers['content-type'] ?? '', p).not.toContain('text/csv');
      }
      expect((await request(app).get('/api/v1/leads').set(h)).status).toBe(200);
      expect((await request(app).patch(`/api/v1/leads/${lead.body.data.id}`).set(h).send({ company: 'N1 fix' })).status).toBe(200);
      expect((await request(app).patch(`/api/v1/LEADS/${lead.body.data.id}`).set(h).send({ company: 'N1 fix 2' })).status).toBe(200);
      expect((await request(app).post('/api/v1/WEBHOOKS').set(h).send({})).status).toBe(403);
      // The customer themself can still export.
      expect((await request(app).get('/api/v1/leads/export').set(tenant(owner))).status).toBe(200);
    });
  });

  describe('N3: last-owner protection is atomic', () => {
    async function orgWithTwoOwners() {
      const a = await register('own-a');
      const b = await register('own-b');
      await prisma.organizationMember.create({ data: { organizationId: a.orgId, userId: b.id, role: 'ORG_OWNER' } });
      const memberB = await prisma.organizationMember.findFirstOrThrow({ where: { organizationId: a.orgId, userId: b.id } });
      const memberA = await prisma.organizationMember.findFirstOrThrow({ where: { organizationId: a.orgId, userId: a.id } });
      return { a, b, memberA, memberB, orgId: a.orgId };
    }
    const owners = (orgId: string) => prisma.organizationMember.count({ where: { organizationId: orgId, role: 'ORG_OWNER' } });

    it('concurrent admin removals of both owners leave exactly one owner (repeated)', async () => {
      for (let i = 0; i < 5; i++) {
        const { a, b, orgId } = await orgWithTwoOwners();
        const results = await Promise.all([
          request(app).delete(`/api/v1/admin/users/${a.id}/memberships/${orgId}`).set(auth(full.token)),
          request(app).delete(`/api/v1/admin/users/${b.id}/memberships/${orgId}`).set(auth(full.token)),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
        expect(await owners(orgId)).toBe(1);
      }
    });

    it('concurrent customer removals (owners removing each other) leave exactly one owner', async () => {
      for (let i = 0; i < 5; i++) {
        const { a, b, memberA, memberB, orgId } = await orgWithTwoOwners();
        const results = await Promise.all([
          request(app).delete(`/api/v1/team/members/${memberB.id}`).set(tenant({ token: a.token, orgId })),
          request(app).delete(`/api/v1/team/members/${memberA.id}`).set(tenant({ token: b.token, orgId })),
        ]);
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(await owners(orgId)).toBe(1);
      }
    });

    it('concurrent mixed demotion + removal paths cannot empty the owners', async () => {
      for (let i = 0; i < 5; i++) {
        const { a, b, memberA, orgId } = await orgWithTwoOwners();
        await Promise.all([
          request(app).post(`/api/v1/admin/users/${b.id}/memberships`).set(auth(full.token)).send({ organizationId: orgId, role: 'VIEWER' }),
          request(app).patch(`/api/v1/team/members/${memberA.id}`).set(tenant({ token: a.token, orgId })).send({ role: 'VIEWER' }),
        ]);
        expect(await owners(orgId)).toBe(1);
      }
    });

    it('legitimate ownership transfer still works, and the empty-org bootstrap is gone', async () => {
      const { a, memberA, memberB, orgId } = await orgWithTwoOwners();
      // b is already owner; a steps down
      const step = await request(app).patch(`/api/v1/team/members/${memberA.id}`).set(tenant({ token: a.token, orgId })).send({ role: 'SALES_REP' });
      expect(step.status).toBe(200);
      expect(await owners(orgId)).toBe(1);
      expect(memberB.role).toBe('ORG_OWNER');

      const empty = await prisma.organization.create({ data: { name: `Empty ${runId}`, slug: `s13-empty-${runId}`, status: 'ACTIVE' } });
      orgIds.push(empty.id);
      const puppet = await register('puppet');
      const grant = await request(app)
        .post(`/api/v1/admin/users/${puppet.id}/memberships`)
        .set(auth(full.token))
        .send({ organizationId: empty.id, role: 'ORG_OWNER' });
      expect(grant.status).toBe(403);
      expect(grant.body.error.code).toBe('ADMIN_MEMBERSHIP_GRANT_BLOCKED');

      // New tenants still get their customer owner.
      const created = await request(app)
        .post('/api/v1/admin/tenants')
        .set(auth(full.token))
        .send({ name: `Onboard ${runId}`, ownerEmail: puppet.email });
      expect(created.status).toBe(201);
      orgIds.push(created.body.data.id);
      expect(await owners(created.body.data.id)).toBe(1);
    });
  });

  describe('N4: integration credential URLs (connect, rotate, request time)', () => {
    let integrationId = '';

    it('connect rejects private/metadata URLs and accepts a public one', async () => {
      for (const baseUrl of ['http://169.254.169.254/latest/meta-data', 'http://127.0.0.1:8080', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/']) {
        const bad = await request(app)
          .post('/api/v1/integrations/email_bison/connect')
          .set(tenant(owner))
          .send({ credentials: { apiKey: 'k-test-123', baseUrl } });
        expect(bad.status, baseUrl).toBe(400);
      }
      const ok = await acceptAnyKey(() =>
      request(app)
        .post('/api/v1/integrations/email_bison/connect')
        .set(tenant(owner))
        .send({ credentials: { apiKey: 'k-test-123', baseUrl: 'https://93.184.216.34' } })
    );
      expect(ok.status).toBe(201);
      integrationId = ok.body.data.id;
    });

    it('credential rotation now validates URLs (previously stored unchecked)', async () => {
      for (const baseUrl of ['http://169.254.169.254/latest/meta-data', 'http://10.0.0.5', 'http://localhost:6379', 'gopher://127.0.0.1:6379/_x']) {
        const bad = await request(app)
          .post(`/api/v1/integrations/${integrationId}/rotate-credentials`)
          .set(tenant(owner))
          .send({ credentials: { apiKey: 'k-rotated', baseUrl } });
        expect(bad.status, baseUrl).toBe(400);
      }
      const latest = await prisma.integrationCredential.findMany({ where: { integrationId } });
      expect(latest).toHaveLength(1); // nothing stored by the rejected rotations

      const good = await request(app)
        .post(`/api/v1/integrations/${integrationId}/rotate-credentials`)
        .set(tenant(owner))
        .send({ credentials: { apiKey: 'k-rotated', baseUrl: 'https://93.184.216.34/' } });
      expect(good.status).toBe(200);
    });

    it('a pre-existing unsafe stored URL is still blocked at request time, with no connection made', async () => {
      let hits = 0;
      const decoy = http.createServer((_q, r) => {
        hits++;
        r.end('{}');
      });
      await new Promise<void>((r) => decoy.listen(0, '127.0.0.1', r));
      const port = (decoy.address() as AddressInfo).port;
      try {
        for (const baseUrl of [`http://127.0.0.1:${port}`, 'http://169.254.169.254']) {
          await prisma.integrationCredential.create({
            data: {
              organizationId: owner.orgId,
              integrationId,
              encryptedPayload: encryptSecret(JSON.stringify({ apiKey: 'k-legacy', baseUrl }), env.ENCRYPTION_KEY),
            },
          });
          const res = await request(app).post(`/api/v1/integrations/${integrationId}/test`).set(tenant(owner)).send({});
          expect(res.status).toBe(200);
          expect(res.body.data.ok).toBe(false);
          expect(String(res.body.data.error)).toMatch(/blocked/i);
        }
        expect(hits).toBe(0);
      } finally {
        decoy.close();
      }
    });
  });

  describe('N5: Ollama / AI provider URLs are default-deny for private networks', () => {
    it('rejects private, loopback and metadata provider URLs for tenants and platform admins', async () => {
      for (const [type, baseUrl] of [
        ['OLLAMA', 'http://localhost:11434'],
        ['OLLAMA', 'http://127.0.0.1:11434'],
        ['OLLAMA', 'http://10.0.0.5:11434'],
        ['OLLAMA', 'http://169.254.169.254'],
        ['OPENAI_COMPATIBLE', 'http://192.168.1.10:8000/v1'],
      ] as const) {
        const tenantRes = await request(app).post('/api/v1/ai/providers').set(tenant(owner)).send({ name: 'Local', type, baseUrl });
        expect(tenantRes.status, `${type} ${baseUrl}`).toBe(400);
        const adminRes = await request(app).post('/api/v1/admin/ai/providers').set(auth(full.token)).send({ name: 'Local', type, baseUrl });
        expect(adminRes.status, `admin ${type} ${baseUrl}`).toBe(400);
      }
      const publicOk = await request(app)
        .post('/api/v1/ai/providers')
        .set(tenant(owner))
        .send({ name: 'Public Ollama', type: 'OLLAMA', baseUrl: 'https://93.184.216.34' });
      expect(publicOk.status).toBe(201);
    });

    it('request-time enforcement: a stored loopback Ollama URL is never contacted', async () => {
      let hits = 0;
      const fakeOllama = http.createServer((_q, r) => {
        hits++;
        r.setHeader('content-type', 'application/json');
        r.end(JSON.stringify({ models: [{ name: 'llama3' }] }));
      });
      await new Promise<void>((r) => fakeOllama.listen(0, '127.0.0.1', r));
      const legacyOrg = await register('ollama-legacy'); // one provider per type per org
      try {
        const provider = await prisma.aIProvider.create({
          data: {
            organizationId: legacyOrg.orgId,
            name: 'Legacy local',
            type: 'OLLAMA',
            baseUrl: `http://127.0.0.1:${(fakeOllama.address() as AddressInfo).port}`,
          },
        });
        const res = await request(app).post(`/api/v1/ai/providers/${provider.id}/test`).set(tenant(legacyOrg)).send({});
        expect(res.status).toBe(200);
        expect(res.body.data.ok).toBe(false);
        expect(String(res.body.data.error)).toMatch(/blocked/i);
        expect(hits).toBe(0);
      } finally {
        fakeOllama.close();
      }
    });
  });
});
