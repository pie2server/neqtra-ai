import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchTransportForTests, setOutboundTransportForTests } from '@neqtra/integrations';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import { runWorkerRecoveryTick } from './workers/scheduler.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdUserEmails: string[] = [];

describe('Independent Engineering Audit — Multi-Tenant Isolation & Worker Reliability', () => {
  let tokenA = '';
  let orgA = '';
  let ws1 = '';
  let ws2 = '';

  let tokenB = '';
  let orgB = '';

  let leadIdWs1 = '';
  let contactIdWs1 = '';
  let conversationIdWs1 = '';
  let docIdWs1 = '';
  let agentIdWs1 = '';
  let integrationIdWs1 = '';
  let webhookIdWs1 = '';
  let workflowIdWs1 = '';
  let meetingIdWs1 = '';
  let ws1ApiKey = '';

  beforeAll(async () => {
    // Provider HTTP goes through the outbound boundary (node:http); route it via the mocked global fetch.
    setOutboundTransportForTests(fetchTransportForTests);
    const emailA = `audit-a-${runId}@neqtra-test.com`;
    const emailB = `audit-b-${runId}@neqtra-test.com`;
    createdUserEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Audit Owner A',
      organizationName: `Audit Org A ${runId}`,
    });
    expect(regA.status).toBe(201);
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    ws1 = regA.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgA);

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
      where: { organizationId: orgA },
      data: { planId: entPlan.id },
    });
    allowOutbound(orgA);

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Audit Owner B',
      organizationName: `Audit Org B ${runId}`,
    });
    expect(regB.status).toBe(201);
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;
    createdOrgIds.push(orgB);
    allowOutbound(orgB);

    // Create second isolated workspace inside Org A
    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({ name: `Isolated Workspace 2 ${runId}` });
    expect(wsRes.status).toBe(201);
    ws2 = wsRes.body.data.id;

    // Seed entities inside ws1
    const leadRes = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        email: `prospect-ws1-${runId}@acme-test.com`,
        firstName: 'Ws1',
        lastName: 'Prospect',
        company: 'Acme WS1',
      });
    expect(leadRes.status).toBe(201);
    leadIdWs1 = leadRes.body.data.id;
    contactIdWs1 = leadRes.body.data.contactId;

    const convRes = await request(app)
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        contactId: contactIdWs1,
        channel: 'email',
        subject: 'WS1 Confidential Thread',
        initialMessage: { bodyText: 'Confidential message inside ws1 only', direction: 'INBOUND' },
      });
    expect(convRes.status).toBe(201);
    conversationIdWs1 = convRes.body.data.id;

    const docRes = await request(app)
      .post('/api/v1/knowledge/documents')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        title: 'WS1 Pricing Sheet',
        sourceType: 'manual',
        content: 'WS1 private enterprise plan details and SLA commitments.',
      });
    expect(docRes.status).toBe(201);
    docIdWs1 = docRes.body.data.id;

    const agentRes = await request(app)
      .post('/api/v1/ai/agents')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: 'WS1 Restricted Agent',
        type: 'SALES_REPLY',
        executionMode: 'APPROVAL_REQUIRED',
        systemInstructions: 'Reply strictly for WS1 prospects.',
      });
    expect(agentRes.status).toBe(201);
    agentIdWs1 = agentRes.body.data.id;

    const integ = await prisma.integration.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        provider: 'INSTANTLY',
        displayName: 'WS1 Instantly Stub',
        status: 'AWAITING_CREDENTIALS',
      },
    });
    integrationIdWs1 = integ.id;

    const hookRes = await request(app)
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ url: 'https://example.com/ws1-hook' });
    expect(hookRes.status).toBe(201);
    webhookIdWs1 = hookRes.body.data.endpoint.id;

    const wfRes = await request(app)
      .post('/api/v1/workflows')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: 'WS1 Trigger Flow',
        triggerType: 'manual',
        definition: {
          nodes: [{ nodeKey: 't1', nodeType: 'trigger', label: 'Start', positionX: 40, positionY: 40, config: {} }],
          edges: [],
        },
      });
    expect(wfRes.status).toBe(201);
    workflowIdWs1 = wfRes.body.data.id;

    const start = new Date(Date.now() + 3600_000);
    const end = new Date(start.getTime() + 1800_000);
    const mtgRes = await request(app)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        title: 'WS1 Discovery Call',
        leadId: leadIdWs1,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
      });
    expect(mtgRes.status).toBe(201);
    meetingIdWs1 = mtgRes.body.data.id;

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: 'WS1 Scoped API Key',
        scopes: [
          'leads:read',
          'leads:write',
          'inbox:read',
          'inbox:reply',
          'agents:read',
          'workspaces:read',
          'workflows:write',
        ],
      });
    expect(keyRes.status).toBe(201);
    ws1ApiKey = keyRes.body.data.plaintextKey;
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdUserEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('blocks intra-organization cross-workspace read/mutate access (ws2 -> ws1) across all core routes', async () => {
    const reqWs2 = (method: 'get' | 'patch' | 'post' | 'delete', path: string) =>
      request(app)[method](path)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Organization-Id', orgA)
        .set('X-Workspace-Id', ws2);

    expect((await reqWs2('get', `/api/v1/leads/${leadIdWs1}`)).status).toBe(404);
    expect((await reqWs2('patch', `/api/v1/leads/${leadIdWs1}`).send({ notes: 'tamper' })).status).toBe(404);
    expect((await reqWs2('get', `/api/v1/contacts/${contactIdWs1}`)).status).toBe(404);
    expect((await reqWs2('get', `/api/v1/conversations/${conversationIdWs1}`)).status).toBe(404);
    expect((await reqWs2('patch', `/api/v1/conversations/${conversationIdWs1}`).send({ status: 'CLOSED' })).status).toBe(404);
    expect((await reqWs2('delete', `/api/v1/knowledge/documents/${docIdWs1}`)).status).toBe(404);
    expect((await reqWs2('get', `/api/v1/ai/agents/${agentIdWs1}`)).status).toBe(404);
    expect((await reqWs2('post', `/api/v1/ai/agents/${agentIdWs1}/pause`)).status).toBe(404);
    expect((await reqWs2('get', `/api/v1/integrations/${integrationIdWs1}`)).status).toBe(404);
    expect((await reqWs2('post', `/api/v1/integrations/${integrationIdWs1}/test`)).status).toBe(404);
    expect((await reqWs2('post', `/api/v1/webhooks/${webhookIdWs1}/rotate-secret`)).status).toBe(404);
    expect((await reqWs2('get', `/api/v1/workflows/${workflowIdWs1}`)).status).toBe(404);
    expect((await reqWs2('post', `/api/v1/workflows/${workflowIdWs1}/publish`)).status).toBe(404);
    expect((await reqWs2('post', `/api/v1/meetings/${meetingIdWs1}/cancel`)).status).toBe(404);
  });

  it('blocks cross-organization access (Org B -> Org A) even if X-Workspace-Id targets ws1', async () => {
    const crossOrg = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(crossOrg.status).toBe(403);

    const crossWs = await request(app)
      .get(`/api/v1/leads/${leadIdWs1}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgB)
      .set('X-Workspace-Id', ws1);
    expect(crossWs.status).toBe(403);
  });

  it('enforces workspace-scoped API key isolation on External REST API and MCP tools', async () => {
    // Seed a lead/conversation in ws2 and confirm ws1-scoped API key cannot read ws2 data
    const leadWs2Res = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws2)
      .send({ email: `ws2-only-${runId}@acme-test.com`, firstName: 'Ws2Only' });
    expect(leadWs2Res.status).toBe(201);

    const convWs2Res = await request(app)
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws2)
      .send({
        contactId: leadWs2Res.body.data.contactId,
        channel: 'email',
        subject: 'WS2 Hidden Thread',
        initialMessage: { bodyText: 'Hidden inside ws2', direction: 'INBOUND' },
      });
    expect(convWs2Res.status).toBe(201);
    const convWs2Id = convWs2Res.body.data.id;

    const extLeads = await request(app)
      .get('/api/external/v1/leads')
      .set('X-Api-Key', ws1ApiKey);
    expect(extLeads.status).toBe(200);
    const emails = (extLeads.body.data as Array<{ contact?: { email?: string } }>).map((l) => l.contact?.email);
    expect(emails).not.toContain(`ws2-only-${runId}@acme-test.com`);

    const mcpGetWs2Thread = await request(app)
      .post('/api/mcp')
      .set('X-Api-Key', ws1ApiKey)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_thread', arguments: { id: convWs2Id } } });
    expect(mcpGetWs2Thread.status).toBe(404);
  });

  it('prevents duplicate sequence/schedule execution under concurrent worker ticks and handles stop/restart rules', async () => {
    // 1. Connect Gmail integration with real encrypted OAuth token + controlled Gmail API response
    await prisma.integration.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        provider: 'GMAIL',
        displayName: 'Test Gmail Channel',
        status: 'CONNECTED',
        oauthTokens: {
          create: {
            organizationId: orgA,
            encryptedAccessToken: encryptSecret('test-worker-gmail-token', env.ENCRYPTION_KEY),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });

    const seqRes = await request(app)
      .post('/api/v1/workflows/sequences')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: `Concurrent Seq ${runId}`,
        stopOnReply: true,
        stopOnMeeting: true,
        respectOptOut: true,
        steps: [
          { stepOrder: 1, delayDays: 0, channel: 'email', subject: 'Step 1', bodyTemplate: 'Hi {{firstName}}' },
          { stepOrder: 2, delayDays: 2, channel: 'email', subject: 'Step 2', bodyTemplate: 'Follow up {{firstName}}' },
        ],
      });
    expect(seqRes.status).toBe(201);
    const seqId = seqRes.body.data.id;

    const contact2 = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        email: `concurrent-step-${runId}@acme-test.com`,
        firstName: 'Concur',
      },
    });

    const enroll = await prisma.workflowEnrollment.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        sequenceId: seqId,
        contactId: contact2.id,
        currentStep: 0,
        nextRunAt: new Date(Date.now() - 5000),
      },
    });

    // Also test WorkflowSchedule atomic lock + stalled RUNNING execution recovery
    const execStalled = await prisma.workflowExecution.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId: workflowIdWs1,
        status: 'RUNNING',
        startedAt: new Date(Date.now() - 10 * 60 * 1000),
        triggerData: {},
      },
    });

    const execSched = await prisma.workflowExecution.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId: workflowIdWs1,
        status: 'WAITING',
        triggerData: {},
      },
    });

    const sched = await prisma.workflowSchedule.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId: workflowIdWs1,
        executionId: execSched.id,
        nextNodeKey: 't1',
        resumeAt: new Date(Date.now() - 5000),
      },
    });

    // Race two concurrent recovery ticks for the same organization with controlled Gmail HTTP response
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: `gmail_worker_${runId}`, threadId: 'thr_worker' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    let tick1;
    let tick2;
    try {
      [tick1, tick2] = await Promise.all([
        runWorkerRecoveryTick({ organizationId: orgA, staleThresholdMs: 60_000, ignoreBusinessHours: true }),
        runWorkerRecoveryTick({ organizationId: orgA, staleThresholdMs: 60_000, ignoreBusinessHours: true }),
      ]);
    } finally {
      fetchSpy.mockRestore();
    }

    expect(tick1.processedSequenceSteps + tick2.processedSequenceSteps).toBe(1);
    expect(tick1.processedSchedules + tick2.processedSchedules).toBe(1);
    expect(tick1.recoveredStalledExecutions + tick2.recoveredStalledExecutions).toBe(1);

    const updatedEnroll = await prisma.workflowEnrollment.findUnique({ where: { id: enroll.id } });
    expect(updatedEnroll?.currentStep).toBe(1);
    const updatedSched = await prisma.workflowSchedule.findUnique({ where: { id: sched.id } });
    expect(updatedSched?.status).toBe('COMPLETED');
    const updatedStalled = await prisma.workflowExecution.findUnique({ where: { id: execStalled.id } });
    expect(updatedStalled?.status).toBe('COMPLETED');

    // Verify stop-on-unsubscribe, stop-on-meeting, and failed-delivery visibility (on ws2 without any integration)
    const optOutContact = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        email: `optout-${runId}@acme-test.com`,
        firstName: 'OptOut',
        optedOut: true,
      },
    });
    const optEnroll = await prisma.workflowEnrollment.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        sequenceId: seqId,
        contactId: optOutContact.id,
        currentStep: 0,
        nextRunAt: new Date(Date.now() - 5000),
      },
    });

    const ws2NoChannelContact = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: ws2,
        email: `fail-delivery-${runId}@acme-test.com`,
        firstName: 'NoChannel',
      },
    });
    const ws2Seq = await prisma.workflowSequence.create({
      data: {
        organizationId: orgA,
        workspaceId: ws2,
        name: `WS2 No Channel ${runId}`,
        steps: {
          create: [{ stepOrder: 1, delayDays: 0, channel: 'email', bodyTemplate: 'Hi {{firstName}}' }],
        },
      },
    });
    const failEnroll = await prisma.workflowEnrollment.create({
      data: {
        organizationId: orgA,
        workspaceId: ws2,
        sequenceId: ws2Seq.id,
        contactId: ws2NoChannelContact.id,
        currentStep: 0,
        nextRunAt: new Date(Date.now() - 5000),
      },
    });

    const stopTick = await runWorkerRecoveryTick({ organizationId: orgA, ignoreBusinessHours: true });
    expect(stopTick.stoppedSequences).toBeGreaterThanOrEqual(1);
    expect(stopTick.failedDeliveries).toBeGreaterThanOrEqual(1);

    const optFinal = await prisma.workflowEnrollment.findUnique({ where: { id: optEnroll.id } });
    expect(optFinal?.status).toBe('STOPPED_OPT_OUT');

    const failFinal = await prisma.workflowEnrollment.findUnique({ where: { id: failEnroll.id } });
    expect(failFinal?.status).toBe('FAILED_DELIVERY');
  });
});
