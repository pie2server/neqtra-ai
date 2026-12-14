import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdEmails: string[] = [];

describe('Admin Dashboard Full Control & User Runtime Sync', () => {
  let adminToken = '';
  let userToken = '';
  let userOrgId = '';
  let createdPlanId = '';
  let createdProviderId = '';
  let createdFlagId = '';

  beforeAll(async () => {
    const adminEmail = `adm-dash-${runId}@neqtra-test.com`;
    const userEmail = `usr-dash-${runId}@neqtra-test.com`;
    createdEmails.push(adminEmail, userEmail);

    const regAdmin = await request(app).post('/api/v1/auth/register').send({
      email: adminEmail,
      password: 'StrongPassword123!',
      fullName: 'Dash Admin',
      organizationName: `Admin Org ${runId}`,
    });
    await prisma.user.update({
      where: { id: regAdmin.body.data.user.id },
      // adminPermissions now defaults to [] (least privilege); grant full admin explicitly.
      data: { isPlatformAdmin: true, adminPermissions: ['*'] },
    });
    const loginAdmin = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: 'StrongPassword123!',
    });
    adminToken = loginAdmin.body.data.accessToken;

    const regUser = await request(app).post('/api/v1/auth/register').send({
      email: userEmail,
      password: 'StrongPassword123!',
      fullName: 'Dash User',
      organizationName: `User Org ${runId}`,
    });
    userToken = regUser.body.data.accessToken;
    userOrgId = regUser.body.data.user.organizations[0].id;
  });

  afterAll(async () => {
    if (createdFlagId) {
      await prisma.featureFlag.deleteMany({ where: { id: createdFlagId } });
    }
    if (createdProviderId) {
      await prisma.aIProvider.deleteMany({ where: { id: createdProviderId } });
    }
    if (createdPlanId) {
      await prisma.plan.deleteMany({ where: { id: createdPlanId } });
    }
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

  it('Admin can inspect users, override tenant subscription/credits, manage plans, OmniRoute AI, and feature flags reflected in /auth/runtime', async () => {
    const usersRes = await request(app)
      .get(`/api/v1/admin/users?search=${runId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.data.length).toBeGreaterThanOrEqual(2);

    const tenantDetail = await request(app)
      .get(`/api/v1/admin/tenants/${userOrgId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(tenantDetail.status).toBe(200);
    expect(tenantDetail.body.data.id).toBe(userOrgId);

    // Override subscription & credits
    const subRes = await request(app)
      .patch(`/api/v1/admin/tenants/${userOrgId}/subscription`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'growth',
        status: 'ACTIVE',
        creditsRemaining: 25000,
        extendDays: 30,
      });
    expect(subRes.status).toBe(200);
    expect(subRes.body.data.creditsRemaining).toBe(25000);
    expect(subRes.body.data.plan.code).toBe('growth');

    // Create & update a Plan
    const planRes = await request(app)
      .post('/api/v1/admin/plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `custom-${runId}`,
        name: `Custom ${runId}`,
        monthlyPriceCents: 19900,
        yearlyPriceCents: 199000,
      });
    expect(planRes.status).toBe(201);
    createdPlanId = planRes.body.data.id;

    const patchPlan = await request(app)
      .patch(`/api/v1/admin/plans/${createdPlanId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ monthlyAiCredits: 75000 });
    expect(patchPlan.status).toBe(200);
    expect(patchPlan.body.data.monthlyAiCredits).toBe(75000);

    // Platform OmniRoute AI Provider (never exposes encryptedApiKey)
    const aiRes = await request(app)
      .post('/api/v1/admin/ai/providers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `OmniRoute ${runId}`,
        type: 'OPENAI_COMPATIBLE',
        // Stage 1.3A: private/loopback provider URLs are refused by default (N5); use a public host.
        baseUrl: 'https://93.184.216.34/v1',
        apiKey: 'sk-omni-test-key',
        defaultModelKey: 'gpt-4o-mini',
        isDefault: false,
      });
    expect(aiRes.status).toBe(201);
    createdProviderId = aiRes.body.data.id;
    expect(aiRes.body.data.hasApiKey).toBe(true);
    expect(JSON.stringify(aiRes.body.data)).not.toContain('sk-omni-test-key');

    // Per-tenant feature flag -> reflected in user /auth/runtime
    const flagRes = await request(app)
      .post('/api/v1/admin/feature-flags')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        key: `beta_control_${runId}`,
        enabled: true,
        description: 'Live admin banner',
        organizationId: userOrgId,
      });
    expect(flagRes.status).toBe(200);
    createdFlagId = flagRes.body.data.id;

    const runtimeRes = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${userToken}`)
      .set('X-Organization-Id', userOrgId);
    expect(runtimeRes.status).toBe(200);
    expect(runtimeRes.body.data.organization.planCode).toBe('growth');
    expect(runtimeRes.body.data.organization.creditsRemaining).toBe(25000);
    expect(runtimeRes.body.data.flags[`beta_control_${runId}`].enabled).toBe(true);
    expect(runtimeRes.body.data.flags[`beta_control_${runId}`].scope).toBe('organization');
  });
});
