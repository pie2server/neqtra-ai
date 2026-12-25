import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];

describe('Unified Super Admin Control Center — RBAC, Operations, Impersonation & Privacy', () => {
  let superAdminId = '';
  let superAdminToken = '';
  let scopedAdminId = '';
  let scopedAdminToken = '';
  let orgOwnerToken = '';
  let orgOwnerRefresh = '';
  let orgOwnerId = '';
  let orgAId = '';
  let wsAId = '';
  let orgBId = '';

  beforeAll(async () => {
    const adminEmail = `adm-cc-${runId}@neqtra-test.com`;
    const scopedEmail = `adm-scoped-${runId}@neqtra-test.com`;
    const ownerEmail = `owner-cc-${runId}@neqtra-test.com`;
    const otherEmail = `other-cc-${runId}@neqtra-test.com`;
    createdEmails.push(adminEmail, scopedEmail, ownerEmail, otherEmail);

    const regAdm = await request(app).post('/api/v1/auth/register').send({
      email: adminEmail,
      password: 'StrongPassword123!',
      fullName: 'CC Super Admin',
      organizationName: `CC Admin Org ${runId}`,
    });
    superAdminId = regAdm.body.data.user.id;
    createdOrgIds.push(regAdm.body.data.user.organizations[0].id);
    await prisma.user.update({
      where: { id: superAdminId },
      data: { isPlatformAdmin: true, adminPermissions: ['*'] },
    });
    const logAdm = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: 'StrongPassword123!',
    });
    superAdminToken = logAdm.body.data.accessToken;

    const regScoped = await request(app).post('/api/v1/auth/register').send({
      email: scopedEmail,
      password: 'StrongPassword123!',
      fullName: 'CC Scoped Support Admin',
      organizationName: `CC Scoped Org ${runId}`,
    });
    scopedAdminId = regScoped.body.data.user.id;
    createdOrgIds.push(regScoped.body.data.user.organizations[0].id);
    await prisma.user.update({
      where: { id: scopedAdminId },
      data: { isPlatformAdmin: true, adminPermissions: ['admin:support:read'] },
    });
    const logScoped = await request(app).post('/api/v1/auth/login').send({
      email: scopedEmail,
      password: 'StrongPassword123!',
    });
    scopedAdminToken = logScoped.body.data.accessToken;

    const regOwner = await request(app).post('/api/v1/auth/register').send({
      email: ownerEmail,
      password: 'StrongPassword123!',
      fullName: 'Customer Owner A',
      organizationName: `Customer Alpha ${runId}`,
    });
    orgOwnerId = regOwner.body.data.user.id;
    orgOwnerToken = regOwner.body.data.accessToken;
    orgOwnerRefresh = regOwner.body.data.refreshToken;
    orgAId = regOwner.body.data.user.organizations[0].id;
    wsAId = regOwner.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgAId);

    const regOther = await request(app).post('/api/v1/auth/register').send({
      email: otherEmail,
      password: 'StrongPassword123!',
      fullName: 'Customer Owner B',
      organizationName: `Customer Beta ${runId}`,
    });
    orgBId = regOther.body.data.user.organizations[0].id;
    createdOrgIds.push(orgBId);
  });

  afterAll(async () => {
    await prisma.platformSetting.deleteMany({ where: { key: 'signups_enabled' } }).catch(() => {});
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('enforces Super Admin RBAC, rejects organization owners, and blocks unauthorized scoped-admin escalation', async () => {
    // Organization Owner cannot touch Super Admin endpoints
    const ownerAdm = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${orgOwnerToken}`);
    expect(ownerAdm.status).toBe(403);

    // Scoped admin with ONLY admin:support:read can read tickets, cannot read billing or adjust credits or impersonate
    const supportOk = await request(app)
      .get('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${scopedAdminToken}`);
    expect(supportOk.status).toBe(200);

    const billingDenied = await request(app)
      .get('/api/v1/admin/billing')
      .set('Authorization', `Bearer ${scopedAdminToken}`);
    expect(billingDenied.status).toBe(403);

    const impDenied = await request(app)
      .post('/api/v1/admin/support/impersonate')
      .set('Authorization', `Bearer ${scopedAdminToken}`)
      .send({ organizationId: orgAId, reason: 'Unauthorized test reason' });
    expect(impDenied.status).toBe(403);

    // Self-demotion blocked on admin user patch
    const selfDemote = await request(app)
      .patch(`/api/v1/admin/users/${superAdminId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isPlatformAdmin: false });
    expect(selfDemote.status).toBe(400);
  });

  it('manages organizations 9-tab detail, internal notes, suspension, user session revocation, and atomic idempotent credit adjustments', async () => {
    // 1. Add internal org note & read 9-tab organization detail
    const noteRes = await request(app)
      .post(`/api/v1/admin/organizations/${orgAId}/notes`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ content: 'Priority onboarding verification requested' });
    expect(noteRes.status).toBe(201);

    const orgDetail = await request(app)
      .get(`/api/v1/admin/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(orgDetail.status).toBe(200);
    expect(orgDetail.body.data.adminNotes.length).toBeGreaterThanOrEqual(1);
    expect(orgDetail.body.data.workspaces.length).toBeGreaterThanOrEqual(1);

    // 2. Suspend & reactivate organization without deleting data
    const susp = await request(app)
      .post(`/api/v1/admin/tenants/${orgAId}/suspend`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ reason: 'Policy compliance suspension check' });
    expect(susp.status).toBe(200);
    expect(susp.body.data.status).toBe('SUSPENDED');

    const react = await request(app)
      .post(`/api/v1/admin/tenants/${orgAId}/reactivate`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({});
    expect(react.status).toBe(200);
    expect(react.body.data.status).toBe('TRIAL'); // back to what it was

    // 3. Atomic & idempotent credit adjustment (prevents negative balances + deduplicates repeats)
    const negRes = await request(app)
      .post('/api/v1/admin/ai-usage/credit-adjustments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        organizationId: orgAId,
        deltaCredits: -999999,
        reason: 'Invalid overdraft probe',
        idempotencyKey: `neg-${runId}`,
      });
    expect(negRes.status).toBe(400);

    const adjKey = `adj-${runId}`;
    const adj1 = await request(app)
      .post('/api/v1/admin/ai-usage/credit-adjustments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        organizationId: orgAId,
        deltaCredits: 250,
        reason: 'Staging onboarding bonus',
        idempotencyKey: adjKey,
      });
    expect(adj1.status).toBe(201);
    const balAfter = adj1.body.data.creditsRemaining;

    const adjDup = await request(app)
      .post('/api/v1/admin/ai-usage/credit-adjustments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        organizationId: orgAId,
        deltaCredits: 250,
        reason: 'Staging onboarding bonus',
        idempotencyKey: adjKey,
      });
    expect(adjDup.status).toBe(200);
    expect(adjDup.body.data.duplicate).toBe(true);
    const subRow = await prisma.subscription.findUnique({ where: { organizationId: orgAId } });
    expect(subRow?.creditsRemaining).toBe(balAfter);

    // 4. User session revocation invalidates existing refresh token
    const revRes = await request(app)
      .post(`/api/v1/admin/users/${orgOwnerId}/revoke-sessions`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({});
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.revokedCount).toBeGreaterThanOrEqual(1);

    const refreshAfter = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: orgOwnerRefresh });
    expect(refreshAfter.status).toBe(401);
  });

  it('protects privacy on inbox-monitor & integrations, manages workflows/support/settings, and enforces explicit audited impersonation restrictions', async () => {
    // 1. Seed a private conversation message & encrypted integration to verify NO leaks on admin views
    const contact = await prisma.contact.create({
      data: {
        organizationId: orgAId,
        workspaceId: wsAId,
        firstName: 'Private',
        email: `priv-${runId}@acme.io`,
      },
    });
    const conv = await prisma.conversation.create({
      data: {
        organizationId: orgAId,
        workspaceId: wsAId,
        contactId: contact.id,
        channel: 'EMAIL',
        subject: 'Top Secret Board Acquisition',
      },
    });
    await prisma.message.create({
      data: {
        organizationId: orgAId,
        conversationId: conv.id,
        senderType: 'HUMAN_AGENT',
        direction: 'OUTBOUND',
        deliveryStatus: 'FAILED',
        bodyText: 'CONFIDENTIAL_PRIVATE_BODY_DO_NOT_EXPOSED_IN_ADMIN',
        metadata: { error: 'SMTP 550 Mailbox unavailable' },
      },
    });
    const integ = await prisma.integration.create({
      data: {
        organizationId: orgAId,
        workspaceId: wsAId,
        provider: 'SMARTLEAD',
        displayName: 'Alpha Smartlead',
        status: 'CONNECTED',
        encryptedWebhookSecret: encryptSecret('secret-wh-should-never-leak', env.ENCRYPTION_KEY),
      },
    });

    const inboxMonitor = await request(app)
      .get('/api/v1/admin/inbox-monitor')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(inboxMonitor.status).toBe(200);
    expect(JSON.stringify(inboxMonitor.body)).not.toContain('CONFIDENTIAL_PRIVATE_BODY');

    const integList = await request(app)
      .get('/api/v1/admin/integrations')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(integList.status).toBe(200);
    expect(JSON.stringify(integList.body)).not.toContain('secret-wh-should-never-leak');

    const disableInteg = await request(app)
      .post(`/api/v1/admin/integrations/${integ.id}/disable`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({});
    expect(disableInteg.status).toBe(200);
    expect(disableInteg.body.data.status).toBe('DISABLED');

    // 2. Support ticket CRUD + Explicit Audited Customer Impersonation
    const ticketRes = await request(app)
      .post('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        organizationId: orgAId,
        subject: 'Investigate failed Smartlead dispatch',
        description: 'Prospect reported bounce alert.',
        severity: 'HIGH',
      });
    expect(ticketRes.status).toBe(201);

    const impRes = await request(app)
      .post('/api/v1/admin/support/impersonate')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        organizationId: orgAId,
        targetUserId: orgOwnerId,
        reason: 'Ticket verification of delivery settings',
      });
    expect(impRes.status).toBe(201);
    const impToken = impRes.body.data.accessToken as string;
    const impSessionId = impRes.body.data.sessionId as string;

    // Impersonation token can inspect target org leads, CANNOT inspect Org B, CANNOT access /admin, CANNOT create API keys
    const impLeadsOk = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${impToken}`)
      .set('X-Organization-Id', orgAId);
    expect(impLeadsOk.status).toBe(200);

    const impOrgBLocked = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${impToken}`)
      .set('X-Organization-Id', orgBId);
    expect(impOrgBLocked.status).toBe(403);

    const impAdminBlocked = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${impToken}`);
    expect(impAdminBlocked.status).toBe(403);

    const impKeyBlocked = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${impToken}`)
      .set('X-Organization-Id', orgAId)
      .send({ name: 'Escalated Key' });
    expect(impKeyBlocked.status).toBe(403);

    // Exit impersonation revokes session immediately
    const endImp = await request(app)
      .post('/api/v1/auth/impersonation/end')
      .set('Authorization', `Bearer ${impToken}`)
      .send({});
    expect(endImp.status).toBe(200);

    const afterExit = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${impToken}`)
      .set('X-Organization-Id', orgAId);
    expect(afterExit.status).toBe(401);

    const secEvents = await request(app)
      .get('/api/v1/admin/security/events')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(secEvents.status).toBe(200);
    expect(
      (secEvents.body.data.activeImpersonations as Array<{ id: string }>).some(
        (s) => s.id === impSessionId
      )
    ).toBe(true);

    // 3. System Health & Workspaces & Platform Settings
    const wsList = await request(app)
      .get('/api/v1/admin/workspaces')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(wsList.status).toBe(200);

    const sysHealth = await request(app)
      .get('/api/v1/admin/system-health')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(sysHealth.status).toBe(200);
    expect(sysHealth.body.data.redis.connected).toBe(true);

    const setOff = await request(app)
      .put('/api/v1/admin/settings')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ key: 'signups_enabled', value: false });
    expect(setOff.status).toBe(200);

    const blockedReg = await request(app).post('/api/v1/auth/register').send({
      email: `blocked-${runId}@acme.io`,
      password: 'StrongPassword123!',
      fullName: 'Blocked Signup',
    });
    expect(blockedReg.status).toBe(409);

    await request(app)
      .put('/api/v1/admin/settings')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ key: 'signups_enabled', value: true });
  });
});
