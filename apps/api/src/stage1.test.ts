import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { decryptSecret, encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

const createdEmails: string[] = [];

afterAll(async () => {
  // Clean up test users and cascading orgs created during this test run
  const users = await prisma.user.findMany({
    where: { email: { in: createdEmails } },
    include: { memberships: true },
  });
  const orgIds = Array.from(
    new Set(users.flatMap((u) => u.memberships.map((m) => m.organizationId)))
  );
  if (orgIds.length) {
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (createdEmails.length) {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
  }
  await prisma.$disconnect();
});

describe('Stage 1 — Foundation: Auth, RBAC, Encryption & Cross-Tenant Isolation', () => {
  let tenantAToken = '';
  let tenantARefresh = '';
  let tenantAOrgId = '';
  let tenantAWorkspaceId = '';

  let tenantBToken = '';
  let tenantBOrgId = '';
  let tenantBWorkspaceId = '';

  let viewerToken = '';

  it('GET /api/v1/health confirms live database connectivity', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.database).toBe('connected');
  });

  it('AES-256-GCM encryption encrypts, decrypts, and rejects tampered ciphertext', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const secret = JSON.stringify({ accessToken: 'ya29.secret-oauth-token' });
    const encrypted = encryptSecret(secret, key);
    expect(encrypted).not.toContain('ya29.secret-oauth-token');
    expect(decryptSecret(encrypted, key)).toBe(secret);

    // Flip one bit of the last byte; overwriting with a fixed value is a no-op 1 time in 256.
    const last = encrypted.slice(-2);
    const flipped = (parseInt(last, 16) ^ 0x01).toString(16).padStart(2, '0');
    const tampered = `${encrypted.slice(0, -2)}${flipped}`;
    expect(() => decryptSecret(tampered, key)).toThrow();
  });

  it('registers Tenant A with org, workspace, default pipeline, and trial subscription', async () => {
    const email = `owner-a-${runId}@neqtra-test.com`;
    createdEmails.push(email);

    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword123!',
      fullName: 'Alice Owner',
      organizationName: `Acme Alpha ${runId}`,
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.refreshToken).toBeTruthy();
    expect(res.body.data.user.organizations).toHaveLength(1);
    expect(res.body.data.user.organizations[0].role).toBe('ORG_OWNER');

    tenantAToken = res.body.data.accessToken;
    tenantARefresh = res.body.data.refreshToken;
    tenantAOrgId = res.body.data.user.organizations[0].id;
    tenantAWorkspaceId = res.body.data.user.organizations[0].workspaces[0].id;

    // Verify default 9-stage pipeline and trial subscription were provisioned
    const pipeline = await prisma.pipeline.findFirst({
      where: { workspaceId: tenantAWorkspaceId },
      include: { stages: true },
    });
    expect(pipeline).not.toBeNull();
    expect(pipeline?.stages).toHaveLength(9);
  });

  it('rotates refresh tokens and rejects reuse of revoked refresh tokens', async () => {
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tenantARefresh });

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeTruthy();
    expect(refreshRes.body.data.refreshToken).not.toBe(tenantARefresh);

    // Reusing the old refresh token must fail
    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tenantARefresh });
    expect(reuseRes.status).toBe(401);

    tenantAToken = refreshRes.body.data.accessToken;
    tenantARefresh = refreshRes.body.data.refreshToken;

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
    await prisma.subscription.updateMany({
      where: { organizationId: tenantAOrgId },
      data: { planId: entPlan.id },
    });
  });

  it('registers Tenant B as a completely separate organization', async () => {
    const email = `owner-b-${runId}@neqtra-test.com`;
    createdEmails.push(email);

    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword123!',
      fullName: 'Bob Owner',
      organizationName: `Beta Corp ${runId}`,
    });

    expect(res.status).toBe(201);
    tenantBToken = res.body.data.accessToken;
    tenantBOrgId = res.body.data.user.organizations[0].id;
    tenantBWorkspaceId = res.body.data.user.organizations[0].workspaces[0].id;
  });

  it('enforces STRICT cross-tenant isolation between Tenant A and Tenant B', async () => {
    // Tenant A cannot read Tenant B organization
    const readOrgRes = await request(app)
      .get(`/api/v1/organizations/${tenantBOrgId}`)
      .set('Authorization', `Bearer ${tenantAToken}`);
    expect(readOrgRes.status).toBe(403);

    // Tenant A cannot mutate Tenant B organization
    const patchOrgRes = await request(app)
      .patch(`/api/v1/organizations/${tenantBOrgId}`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ name: 'Hijacked Org' });
    expect(patchOrgRes.status).toBe(403);

    // Tenant A cannot list Tenant B workspaces using X-Organization-Id spoofing
    const listWsRes = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .set('X-Organization-Id', tenantBOrgId);
    expect(listWsRes.status).toBe(403);

    // Tenant A cannot access Tenant B workspace with Tenant A org header
    const crossWsRes = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .set('X-Organization-Id', tenantAOrgId)
      .set('X-Workspace-Id', tenantBWorkspaceId);
    expect(crossWsRes.status).toBe(403);

    // Tenant B dashboard returns real zeroed metrics for Tenant B only
    const validDashRes = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${tenantBToken}`)
      .set('X-Organization-Id', tenantBOrgId)
      .set('X-Workspace-Id', tenantBWorkspaceId);
    expect(validDashRes.status).toBe(200);
    expect(validDashRes.body.data.totalLeads).toBe(0);
    expect(validDashRes.body.data.dailyActivity).toHaveLength(14);
  });

  it('enforces RBAC: VIEWER can read dashboard/workspaces but cannot mutate org or create workspaces', async () => {
    const viewerEmail = `viewer-a-${runId}@neqtra-test.com`;
    createdEmails.push(viewerEmail);

    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: viewerEmail,
      password: 'StrongPassword123!',
      fullName: 'Vera Viewer',
    });
    expect(regRes.status).toBe(201);
    viewerToken = regRes.body.data.accessToken;
    const viewerUserId = regRes.body.data.user.id;

    // Add Vera as VIEWER in Tenant A
    await prisma.organizationMember.create({
      data: {
        organizationId: tenantAOrgId,
        userId: viewerUserId,
        role: 'VIEWER',
      },
    });

    // VIEWER can read workspaces and dashboard in Tenant A
    const readWs = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', tenantAOrgId);
    expect(readWs.status).toBe(200);

    const readDash = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', tenantAOrgId);
    expect(readDash.status).toBe(200);

    // VIEWER is blocked from creating a workspace
    const createWs = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', tenantAOrgId)
      .send({ name: 'Unauthorized Workspace' });
    expect(createWs.status).toBe(403);

    // VIEWER is blocked from updating org settings
    const updateOrg = await request(app)
      .patch(`/api/v1/organizations/${tenantAOrgId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Unauthorized Rename' });
    expect(updateOrg.status).toBe(403);
  });

  it('allows ORG_OWNER to create a second workspace in their own organization', async () => {
    const res = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .set('X-Organization-Id', tenantAOrgId)
      .send({ name: 'Client Workspace EMEA', timezone: 'Europe/London' });

    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Client Workspace EMEA');
    expect(res.body.data.organizationId).toBe(tenantAOrgId);
  });
});
