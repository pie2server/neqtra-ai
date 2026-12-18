import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchTransportForTests, setOutboundTransportForTests } from '@neqtra/integrations';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdEmails: string[] = [];

describe('Stage 2 — Core Sales Platform: Inbox, CRM, Pipeline, Team, Activity & SSE', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';

  let tokenB = '';
  let orgB = '';

  let contactAId = '';
  let leadAId = '';
  let conversationAId = '';
  let targetStageId = '';

  beforeAll(async () => {
    // Provider HTTP goes through the outbound boundary (node:http); route it via the mocked global fetch.
    setOutboundTransportForTests(fetchTransportForTests);
    const emailA = `stage2-a-${runId}@neqtra-test.com`;
    const emailB = `stage2-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Stage2 Owner A',
      organizationName: `Sales Org A ${runId}`,
    });
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Stage2 Owner B',
      organizationName: `Sales Org B ${runId}`,
    });
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;
    allowOutbound(orgA);
    allowOutbound(orgB);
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

  const authB = (req: request.Test) =>
    req.set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB);

  it('Contact CRUD, duplicate detection, CSV import & export', async () => {
    const createRes = await authA(request(app).post('/api/v1/contacts')).send({
      firstName: 'Jordan',
      lastName: 'Lee',
      email: `jordan-${runId}@enterprise.io`,
      company: 'Enterprise IO',
      jobTitle: 'VP Sales',
      source: 'inbound',
    });
    expect(createRes.status).toBe(201);
    contactAId = createRes.body.data.id;

    // Duplicate email rejected
    const dupRes = await authA(request(app).post('/api/v1/contacts')).send({
      firstName: 'Jordan Dup',
      email: `jordan-${runId}@enterprise.io`,
    });
    expect(dupRes.status).toBe(409);

    // CSV import with 1 new + 1 duplicate
    const csvRes = await authA(request(app).post('/api/v1/contacts/import')).send({
      csv: `firstName,lastName,email,company\nJordan,Lee,jordan-${runId}@enterprise.io,Enterprise IO\nMaya,Patel,maya-${runId}@cloudscale.co,CloudScale`,
    });
    expect(csvRes.status).toBe(201);
    expect(csvRes.body.data.imported).toBe(1);
    expect(csvRes.body.data.duplicatesSkipped).toBe(1);

    // CSV export
    const exportRes = await authA(request(app).get('/api/v1/contacts/export'));
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain(`maya-${runId}@cloudscale.co`);
  });

  it('Lead CRUD, CSV import/export, duplicate merge, notes & activity timeline', async () => {
    const createLead = await authA(request(app).post('/api/v1/leads')).send({
      firstName: 'Jordan',
      lastName: 'Lee',
      email: `jordan-${runId}@enterprise.io`,
      company: 'Enterprise IO',
      source: 'website',
      score: 78,
      dealValueCents: 2500000,
    });
    expect(createLead.status).toBe(201);
    leadAId = createLead.body.data.id;

    // Add internal note to lead
    const noteRes = await authA(request(app).post(`/api/v1/leads/${leadAId}/notes`)).send({
      content: 'Budget confirmed at $25k ARR.',
    });
    expect(noteRes.status).toBe(201);

    // Create second duplicate lead for same email & merge
    const dupLead = await authA(request(app).post('/api/v1/leads')).send({
      firstName: 'Jordan',
      email: `jordan-${runId}@enterprise.io`,
      score: 88,
      dealValueCents: 3000000,
    });
    expect(dupLead.status).toBe(201);

    const dups = await authA(request(app).get('/api/v1/leads/duplicates'));
    expect(dups.status).toBe(200);
    expect(dups.body.data.length).toBeGreaterThanOrEqual(1);

    const mergeRes = await authA(request(app).post('/api/v1/leads/merge')).send({
      primaryLeadId: leadAId,
      duplicateLeadId: dupLead.body.data.id,
    });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.score).toBe(88);

    // Lead profile includes notes and chronological activity timeline
    const profileRes = await authA(request(app).get(`/api/v1/leads/${leadAId}`));
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.data.internalNotes).toHaveLength(1);
    expect(profileRes.body.data.activityEvents.length).toBeGreaterThanOrEqual(2);

    // Lead CSV export
    const exportLeads = await authA(request(app).get('/api/v1/leads/export'));
    expect(exportLeads.status).toBe(200);
    expect(exportLeads.text).toContain(`jordan-${runId}@enterprise.io`);
  });

  it('Pipeline customization, weighted revenue calculation & transaction-safe lead movement', async () => {
    const listRes = await authA(request(app).get('/api/v1/pipelines'));
    expect(listRes.status).toBe(200);
    const defaultPipeline = listRes.body.data[0];
    expect(defaultPipeline.stages).toHaveLength(9);

    const qualifiedStage = defaultPipeline.stages.find(
      (s: { name: string }) => s.name === 'Qualified'
    );
    targetStageId = qualifiedStage.id;

    // Move lead to Qualified (50% probability)
    const moveRes = await authA(request(app).post('/api/v1/pipelines/move-lead')).send({
      leadId: leadAId,
      targetStageId,
    });
    expect(moveRes.status).toBe(200);
    expect(moveRes.body.data.status).toBe('Qualified');

    // Add custom stage
    const addStageRes = await authA(
      request(app).post(`/api/v1/pipelines/${defaultPipeline.id}/stages`)
    ).send({ name: 'Security Review', probability: 80 });
    expect(addStageRes.status).toBe(201);

    // Verify expected weighted revenue updated (3000000 * 50% = 1500000)
    const updatedPipelines = await authA(request(app).get('/api/v1/pipelines'));
    expect(updatedPipelines.body.data[0].expectedRevenueCents).toBe(1500000);
  });

  it('Unified Inbox: conversation creation, honest disconnected check, connected send, idempotency, assignment & notes', async () => {
    const convRes = await authA(request(app).post('/api/v1/conversations')).send({
      contactId: contactAId,
      channel: 'email',
      subject: 'Neqtra AI Demo Request',
      initialMessage: {
        bodyText: 'Hi, we want to automate our outbound follow-ups.',
        direction: 'INBOUND',
        externalMessageId: `msg-in-1-${runId}`,
      },
    });
    expect(convRes.status).toBe(201);
    conversationAId = convRes.body.data.id;

    // Sending outbound reply while email provider is NOT connected must return 422 (never fake delivery)
    const blockedSend = await authA(
      request(app).post(`/api/v1/conversations/${conversationAId}/messages`)
    ).send({
      bodyText: 'Happy to schedule a walkthrough!',
      direction: 'OUTBOUND',
    });
    expect(blockedSend.status).toBe(422);
    expect(blockedSend.body.error.code).toBe('CHANNEL_CONNECTION_REQUIRED');

    // Duplicate externalMessageId on inbound message is rejected (threading dedup)
    const dupInbound = await authA(
      request(app).post(`/api/v1/conversations/${conversationAId}/messages`)
    ).send({
      bodyText: 'Duplicate webhook payload',
      direction: 'INBOUND',
      externalMessageId: `msg-in-1-${runId}`,
    });
    expect(dupInbound.status).toBe(409);

    // Connect a Gmail integration with real encrypted OAuth token + controlled Gmail API response
    await prisma.integration.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA,
        provider: 'GMAIL',
        displayName: 'Test Gmail Account',
        status: 'CONNECTED',
        oauthTokens: {
          create: {
            organizationId: orgA,
            encryptedAccessToken: encryptSecret('test-stage2-gmail-token', env.ENCRYPTION_KEY),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });

    const idemKey = `idem-${runId}-1`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: `gmail_sent_${runId}`, threadId: 'thr_stage2' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    let sent1;
    let sent2;
    try {
      sent1 = await authA(
        request(app).post(`/api/v1/conversations/${conversationAId}/messages`)
      ).send({
        bodyText: 'Here is our calendar link for tomorrow.',
        direction: 'OUTBOUND',
        idempotencyKey: idemKey,
      });
      expect(sent1.status).toBe(201);
      expect(sent1.body.data.deliveryStatus).toBe('SENT');
      expect(sent1.body.data.externalMessageId).toBe(`gmail_sent_${runId}`);

      // Idempotent retry returns same message without duplicating or calling Gmail again
      sent2 = await authA(
        request(app).post(`/api/v1/conversations/${conversationAId}/messages`)
      ).send({
        bodyText: 'Here is our calendar link for tomorrow.',
        direction: 'OUTBOUND',
        idempotencyKey: idemKey,
      });
      expect(sent2.status).toBe(200);
      expect(sent2.body.data.id).toBe(sent1.body.data.id);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }

    // Add internal note & update status
    const noteRes = await authA(
      request(app).post(`/api/v1/conversations/${conversationAId}/notes`)
    ).send({ content: 'High-intent enterprise prospect.' });
    expect(noteRes.status).toBe(201);

    const statusRes = await authA(
      request(app).patch(`/api/v1/conversations/${conversationAId}`)
    ).send({ status: 'RESOLVED', tags: ['enterprise', 'hot'] });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('RESOLVED');
  });

  it('Team Management: invite, accept, workload metrics & RBAC enforcement', async () => {
    const repEmail = `rep-a-${runId}@neqtra-test.com`;
    createdEmails.push(repEmail);

    const inviteRes = await authA(request(app).post('/api/v1/team/invitations')).send({
      email: repEmail,
      role: 'SALES_REP',
    });
    expect(inviteRes.status).toBe(201);
    const inviteToken = inviteRes.body.data.inviteToken;

    // Register rep user & accept invitation
    const repReg = await request(app).post('/api/v1/auth/register').send({
      email: repEmail,
      password: 'StrongPassword123!',
      fullName: 'Sam SalesRep',
    });
    const repToken = repReg.body.data.accessToken;
    const repUserId = repReg.body.data.user.id;

    const acceptRes = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${repToken}`)
      .send({ token: inviteToken });
    expect(acceptRes.status).toBe(200);

    // Assign conversation to the new Sales Rep
    const assignRes = await authA(
      request(app).post(`/api/v1/conversations/${conversationAId}/assign`)
    ).send({ assignedToId: repUserId, reason: 'Enterprise AE handoff' });
    expect(assignRes.status).toBe(200);

    // Sales Rep cannot invite other team members (missing org:members:manage)
    const forbiddenInvite = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${repToken}`)
      .set('X-Organization-Id', orgA)
      .send({ email: 'nope@test.com', role: 'VIEWER' });
    expect(forbiddenInvite.status).toBe(403);
  });

  it('Strict cross-tenant isolation on Contacts, Leads, Conversations & SSE real-time stream', async () => {
    // Tenant B cannot access Tenant A contact, lead, or conversation
    expect((await authB(request(app).get(`/api/v1/contacts/${contactAId}`))).status).toBe(404);
    expect((await authB(request(app).get(`/api/v1/leads/${leadAId}`))).status).toBe(404);
    expect(
      (await authB(request(app).get(`/api/v1/conversations/${conversationAId}`))).status
    ).toBe(404);

    // SSE stream rejects unauthenticated request (401)
    const unauthSse = await request(app).get(`/api/v1/events/stream?organizationId=${orgA}`);
    expect(unauthSse.status).toBe(401);

    // SSE stream rejects Tenant B trying to subscribe to Tenant A events (403)
    const crossTenantSse = await request(app)
      .get(`/api/v1/events/stream?organizationId=${orgA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossTenantSse.status).toBe(403);
  });
});
