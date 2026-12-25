import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdEmails: string[] = [];

describe('Stage 6 — Analytics, Revenue Intelligence, Usage, Billing Webhooks, Reports & Super Admin', () => {
  let apiKeyA = '';
  let tokenA = '';
  let orgA = '';
  let wsA = '';

  let adminToken = '';

  beforeAll(async () => {
    const emailA = `stage6-a-${runId}@neqtra-test.com`;
    const adminEmail = `stage6-admin-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, adminEmail);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Stage6 Owner A',
      organizationName: `Rev Org A ${runId}`,
    });
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;

    // Register & promote a Platform Super Admin
    const regAdmin = await request(app).post('/api/v1/auth/register').send({
      email: adminEmail,
      password: 'StrongPassword123!',
      fullName: 'Platform Super Admin',
      organizationName: `Platform Ops ${runId}`,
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

    // Seed 2 leads in Tenant A (1 Won for $12,000, 1 Qualified for $10,000)
    const pipelines = await request(app)
      .get('/api/v1/pipelines')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
    const stages = pipelines.body.data[0].stages;
    const wonStage = stages.find((s: { isWon: boolean }) => s.isWon);
    const qualifiedStage = stages.find((s: { name: string }) => s.name === 'Qualified');

    await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        firstName: 'Won',
        email: `won-${runId}@acme.io`,
        score: 95,
        stageId: wonStage.id,
        status: 'Won',
        dealValueCents: 1200000,
        source: 'inbound',
      });

    await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        firstName: 'Qual',
        email: `qual-${runId}@acme.io`,
        score: 78,
        stageId: qualifiedStage.id,
        status: 'Qualified',
        dealValueCents: 1000000,
        source: '',
      });
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { in: createdEmails } },
      include: { memberships: true },
    });
    const orgIds = Array.from(
      new Set(users.flatMap((u) => u.memberships.map((m) => m.organizationId)))
    );
    if (orgIds.length) {
      await prisma.paymentTransaction.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.savedReport.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    }
    if (createdEmails.length) {
      await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    }
    await prisma.$disconnect();
  });

  const authA = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);

  it('Sales funnel, lead attribution, usage metering & separated revenue intelligence are accurate', async () => {
    const sales = await authA(request(app).get('/api/v1/analytics/sales'));
    expect(sales.status).toBe(200);
    expect(sales.body.data.actualWonRevenueCents).toBe(1200000);
    // Qualified ($10,000 * 50% = $5,000)
    expect(sales.body.data.estimatedWeightedPipelineCents).toBe(500000);

    const leads = await authA(request(app).get('/api/v1/analytics/leads'));
    expect(leads.status).toBe(200);
    expect(leads.body.data.totalLeads).toBe(2);
    expect(leads.body.data.scoreDistribution.veryHot).toBe(1);
    expect(leads.body.data.scoreDistribution.hot).toBe(1);
    expect(
      leads.body.data.bySource.some((s: { source: string }) => s.source === 'unattributed')
    ).toBe(true);

    const usage = await authA(request(app).get('/api/v1/usage'));
    expect(usage.status).toBe(200);
    expect(usage.body.data.totals.leads).toBe(2);
    expect(usage.body.data.metrics.length).toBeGreaterThanOrEqual(5);
  });

  it('Stripe & Razorpay webhooks enforce HMAC signatures, prevent duplicates, and activate paid subscription + MRR', async () => {
    const prevStripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const prevRzpSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const stripeSecret = 'whsec_test_stripe_stage6_only';
    const rzpSecret = 'whsec_test_rzp_stage6_only';
    process.env.STRIPE_WEBHOOK_SECRET = stripeSecret;
    process.env.RAZORPAY_WEBHOOK_SECRET = rzpSecret;
    try {
      const stripeBody = {
        id: `evt_stripe_${runId}`,
        type: 'invoice.paid',
        data: {
          object: {
            id: `in_stripe_${runId}`,
            amount_paid: 14900,
            currency: 'usd',
            metadata: { organizationId: orgA, planCode: 'growth' },
          },
        },
      };
      const rawStripe = JSON.stringify(stripeBody);
      const ts = Math.floor(Date.now() / 1000);
      const sig = crypto
        .createHmac('sha256', stripeSecret)
        .update(`${ts}.${rawStripe}`)
        .digest('hex');

      // Invalid signature rejected (401)
      const badSig = await request(app)
        .post('/api/v1/billing/webhooks/stripe')
        .set('stripe-signature', `t=${ts},v1=0000`)
        .send(stripeBody);
      expect(badSig.status).toBe(401);

      // Valid Stripe webhook activates subscription on Growth plan
      const okStripe = await request(app)
        .post('/api/v1/billing/webhooks/stripe')
        .set('stripe-signature', `t=${ts},v1=${sig}`)
        .send(stripeBody);
      expect(okStripe.status).toBe(201);
      expect(okStripe.body.data.duplicate).toBe(false);

      // Duplicate Stripe webhook idempotently ignored
      const dupStripe = await request(app)
        .post('/api/v1/billing/webhooks/stripe')
        .set('stripe-signature', `t=${ts},v1=${sig}`)
        .send(stripeBody);
      expect(dupStripe.status).toBe(200);
      expect(dupStripe.body.data.duplicate).toBe(true);

      // Verify Revenue Intelligence separates CRM ($12,000) vs Subscription MRR ($149) vs Cash Collected ($149)
      const rev = await authA(request(app).get('/api/v1/analytics/revenue'));
      expect(rev.status).toBe(200);
      expect(rev.body.data.crmClosedWonValueCents).toBe(1200000);
      expect(rev.body.data.subscriptionMrrCents).toBe(14900);
      expect(rev.body.data.subscriptionArrCents).toBe(14900 * 12);
      expect(rev.body.data.cashCollectedCents).toBe(14900);

      // Razorpay HMAC verification
      const rzpBody = {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_rzp_${runId}`,
              amount: 4900,
              currency: 'USD',
              notes: { organizationId: orgA },
            },
          },
        },
      };
      const rzpSig = crypto
        .createHmac('sha256', rzpSecret)
        .update(JSON.stringify(rzpBody))
        .digest('hex');

      const okRzp = await request(app)
        .post('/api/v1/billing/webhooks/razorpay')
        .set('x-razorpay-signature', rzpSig)
        .set('x-razorpay-event-id', `rzp_evt_${runId}`)
        .send(rzpBody);
      expect(okRzp.status).toBe(201);
    } finally {
      if (prevStripeSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = prevStripeSecret;
      if (prevRzpSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
      else process.env.RAZORPAY_WEBHOOK_SECRET = prevRzpSecret;
    }
  });

  it('Saved Reports CSV export & SHA-256 hashed API Keys work securely', async () => {
    const rep = await authA(request(app).post('/api/v1/reports')).send({
      name: 'Pipeline Audit CSV',
      reportType: 'leads',
    });
    expect(rep.status).toBe(201);

    const csv = await authA(request(app).get(`/api/v1/reports/${rep.body.data.id}/export`));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(`won-${runId}@acme.io`);

    const keyRes = await authA(request(app).post('/api/v1/api-keys')).send({
      name: 'CI Webhook Key',
    });
    expect(keyRes.status).toBe(201);
    expect(keyRes.body.data.plaintextKey).toMatch(/^nq_live_/);
    apiKeyA = keyRes.body.data.plaintextKey;

    const listKeys = await authA(request(app).get('/api/v1/api-keys'));
    expect(JSON.stringify(listKeys.body)).not.toContain(keyRes.body.data.plaintextKey);
  });

  it('Platform Super Admin enforces strict role separation, tenant suspension (preserving data) & reactivation', async () => {
    // Ordinary ORG_OWNER MUST be blocked from /api/v1/admin/*
    const forbidden = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(forbidden.status).toBe(403);

    // Super Admin accesses overview & system health
    const overview = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);
    expect(overview.body.data.totalTenants).toBeGreaterThanOrEqual(2);

    const health = await request(app)
      .get('/api/v1/admin/system-health')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(health.status).toBe(200);
    expect(health.body.data.database.status).toBe('connected');

    // Suspend Tenant A -> blocks Tenant A API requests without deleting data
    const suspend = await request(app)
      .post(`/api/v1/admin/tenants/${orgA}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Billing compliance review' });
    expect(suspend.status).toBe(200);

    const blockedTenant = await authA(request(app).get('/api/v1/leads'));
    expect(blockedTenant.status).toBe(403);

    // A new business or an API key is no way around it
    const another = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: `Escape ${runId}` });
    expect(another.status).toBe(403);
    const viaKey = await request(app)
      .get('/api/external/v1/leads')
      .set('Authorization', `Bearer ${apiKeyA}`);
    expect(viaKey.status).toBe(403);

    // Reactivate Tenant A -> restores access with all data intact
    const reactivate = await request(app)
      .post(`/api/v1/admin/tenants/${orgA}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactivate.status).toBe(200);

    const restoredTenant = await authA(request(app).get('/api/v1/leads'));
    expect(restoredTenant.status).toBe(200);
    expect(restoredTenant.body.data).toHaveLength(2);
  });
});
