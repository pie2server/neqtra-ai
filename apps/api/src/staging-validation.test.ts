import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchTransportForTests, setOutboundTransportForTests } from '@neqtra/integrations';
import { prisma } from '@neqtra/database';
import { MockAIProviderTransport, type AICompletionRequest, type AICompletionTransport } from '@neqtra/ai-engine';
import { signWebhookPayload } from '@neqtra/integrations';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { resolveFreshOAuthAccessToken } from './lib/oauth-refresh.js';
import { closeRedisConnections } from './lib/redis.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';
import { closeBullMQQueues, enqueueWorkflowExecutionJob } from './workers/queues.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const bullPrefix = `neqtra_stg_${runId}`;

describe('Controlled Staging Workflow & Phase 4 Resilience Validation', () => {
  beforeAll(() => {
    setAITransportForTests(new MockAIProviderTransport());
    vi.stubEnv('OPENAI_API_KEY', 'test');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
    // Provider HTTP goes through the outbound boundary (node:http); route it via the mocked global fetch.
    setOutboundTransportForTests(fetchTransportForTests);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    setAITransportForTests(new MockAIProviderTransport());
    await closeBullMQQueues();
    await closeRedisConnections();
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('Phase 3 (Internal Harness): Org/Workspace, VIEWER RBAC, CSV Import, Agent, Inbound Webhook Match, AI Draft/Credit, & Cross-Tenant Isolation', async () => {
    const ownerEmail = `stg-owner-${runId}@acme-test.local`;
    const viewerEmail = `stg-viewer-${runId}@acme-test.local`;
    const tenantBEmail = `stg-other-${runId}@beta-test.local`;
    createdEmails.push(ownerEmail, viewerEmail, tenantBEmail);

    // 1. Create Organization & extra Workspace
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: ownerEmail,
      password: 'StrongPassword123!',
      fullName: 'Staging Owner',
      organizationName: `Staging Acme ${runId}`,
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken as string;
    const orgA = regA.body.data.user.organizations[0].id as string;
    const ws1 = regA.body.data.user.organizations[0].workspaces[0].id as string;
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

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({ name: `EMEA Workspace ${runId}`, timezone: 'Europe/London' });
    expect(wsRes.status).toBe(201);
    const wsEmea = wsRes.body.data.id as string;

    // 2. Invite & register restricted VIEWER user
    const invRes = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({ email: viewerEmail, role: 'VIEWER' });
    expect(invRes.status).toBe(201);
    const inviteToken = invRes.body.data.inviteToken as string;

    const regV = await request(app).post('/api/v1/auth/register').send({
      email: viewerEmail,
      password: 'StrongPassword123!',
      fullName: 'Staging Viewer',
    });
    expect(regV.status).toBe(201);
    const tokenV = regV.body.data.accessToken as string;
    createdOrgIds.push(regV.body.data.user.organizations[0].id);

    const accRes = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${tokenV}`)
      .send({ token: inviteToken });
    expect(accRes.status).toBe(200);

    // Restricted VIEWER cannot create AI agents or import leads (403)
    const viewerCreateAgent = await request(app)
      .post('/api/v1/ai/agents')
      .set('Authorization', `Bearer ${tokenV}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ name: 'Blocked', agentType: 'SALES_REPLY' });
    expect(viewerCreateAgent.status).toBe(403);

    // Seed org AI provider (tested via MockAIProviderTransport in NODE_ENV=test; live key absence documented)
    await prisma.aIProvider.create({
      data: {
        organizationId: orgA,
        name: 'Staging Mock OpenAI Harness',
        type: 'OPENAI',
        defaultModelKey: 'gpt-4o-mini',
        isDefault: true,
        isEnabled: true,
        status: 'CONNECTED',
      },
    });

    // 4. Import small test lead CSV
    const leadEmail = `authorized-prospect-${runId}@example.com`;
    const csvRes = await request(app)
      .post('/api/v1/leads/import')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        csv: `firstName,lastName,email,company,jobTitle\nAlex,Buyer,${leadEmail},ExampleCorp,VP Sales`,
      });
    expect(csvRes.status).toBe(201);
    expect(csvRes.body.data.imported).toBe(1);

    // 5. Create Sales AI Agent & activate
    const agentRes = await request(app)
      .post('/api/v1/ai/agents')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: `Staging Sales Agent ${runId}`,
        agentType: 'SALES_REPLY',
        autoSendEnabled: false,
        requireApproval: true,
        confidenceThreshold: 0.75,
        systemInstructions: 'Be helpful and never fabricate pricing or meeting slots.',
      });
    expect(agentRes.status).toBe(201);
    const agentId = agentRes.body.data.id as string;

    const playgroundTestRes = await request(app)
      .post(`/api/v1/ai/agents/${agentId}/test`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ message: 'Tell me about Neqtra pricing and availability.' });
    expect(playgroundTestRes.status).toBe(200);

    const actRes = await request(app)
      .post(`/api/v1/ai/agents/${agentId}/activate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(actRes.status).toBe(200);

    // Connect Smartlead (returns encrypted per-integration webhook secret; unverified against live vendor API)
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ ok: true }));
    const integRes = await request(app)
      .post('/api/v1/integrations/smartlead/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ displayName: 'Staging Smartlead Hook', credentials: { apiKey: `sl_test_${runId}` } });
    expect(integRes.status).toBe(201);
    const integId = integRes.body.data.id as string;
    const whSecret = integRes.body.data.webhookSecret as string;

    // 7 & 8. Signed inbound reply webhook matches imported Contact & creates Conversation/Message
    const whBody = JSON.stringify({
      eventType: 'reply.received',
      fromEmail: leadEmail,
      firstName: 'Alex',
      subject: 'Pricing & Walkthrough Question',
      text: 'Hi team, we want to book a walkthrough call for our 25-seat team.',
    });
    const sig = signWebhookPayload(whBody, whSecret);
    const inboundRes = await request(app)
      .post(`/api/v1/integrations/inbound/smartlead/${integId}`)
      .set('Content-Type', 'application/json')
      .set('X-Neqtra-Signature', sig.signatureHeader)
      .set('X-Idempotency-Key', `stg-wh-${runId}`)
      .send(whBody);
    expect(inboundRes.status).toBe(201);

    // Locate conversation matched to Alex Buyer
    const convsRes = await request(app)
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(convsRes.status).toBe(200);
    const convId = convsRes.body.data[0].id as string;

    // 9 & 13. Run AI message generation/approval queue & verify atomic Subscription.creditsRemaining deduction
    const subBefore = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
    const draftRes = await request(app)
      .post('/api/v1/ai/process-incoming')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        contactEmail: leadEmail,
        firstName: 'Alex',
        agentId,
        bodyText: 'Can we book a walkthrough call next Tuesday?',
      });
    expect(draftRes.status).toBe(201);

    const approvalRecord = await prisma.approvalRequest.findFirst({
      where: { organizationId: orgA, conversationId: draftRes.body.data.conversationId ?? convId },
      orderBy: { createdAt: 'desc' },
    });
    expect(approvalRecord?.status).toBe('PENDING');
    const approvalId = approvalRecord!.id;

    const subAfter = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
    expect(subAfter!.creditsRemaining).toBeLessThan(subBefore!.creditsRemaining);

    // 10. Verify approval workflow control (approve with mocked provider reject/edit vs honest delivery failure without live campaign)
    const editReject = await request(app)
      .post(`/api/v1/ai/approvals/${approvalId}/reject`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ reason: 'Awaiting live connected external mailbox in staging' });
    expect(editReject.status).toBe(200);
    expect(editReject.body.data.status).toBe('REJECTED');

    // 12. Verify CRM Lead + Activity updates
    const leadRow = await prisma.lead.findFirst({ where: { organizationId: orgA, workspaceId: ws1 } });
    expect(leadRow).toBeTruthy();
    const activities = await prisma.activityEvent.findMany({ where: { organizationId: orgA, workspaceId: ws1 } });
    expect(activities.length).toBeGreaterThanOrEqual(1);

    // 14. Cross-Tenant Isolation (Tenant B + Org A's second workspace EMEA)
    const regB = await request(app).post('/api/v1/auth/register').send({
      email: tenantBEmail,
      password: 'StrongPassword123!',
      fullName: 'Tenant B Attacker',
      organizationName: `Staging Beta ${runId}`,
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken as string;
    const orgB = regB.body.data.user.organizations[0].id as string;
    createdOrgIds.push(orgB);

    expect(
      (
        await request(app)
          .get(`/api/v1/conversations/${convId}`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('X-Organization-Id', orgB)
      ).status
    ).toBe(404);

    // Cross-workspace isolation inside SAME Org A (wsEmea cannot see ws1's conversation/leads)
    const emeaLeads = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsEmea);
    expect(emeaLeads.status).toBe(200);
    expect(emeaLeads.body.data.length).toBe(0);
  });

  it('Phase 4: Worker SIGKILL crash recovery, Redis outage fallback, OAuth refresh rotation, and AI provider failure credit refund', async () => {
    const email = `res-${runId}@neqtra-test.com`;
    createdEmails.push(email);
    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword123!',
      fullName: 'Resilience Owner',
      organizationName: `Resilience Org ${runId}`,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken as string;
    const orgId = reg.body.data.user.organizations[0].id as string;
    const wsId = reg.body.data.user.organizations[0].workspaces[0].id as string;
    createdOrgIds.push(orgId);

    // 1. AI provider failure MUST refund reserved credits atomically
    await prisma.aIProvider.create({
      data: {
        organizationId: orgId,
        name: 'Failing AI Provider',
        type: 'OPENAI',
        defaultModelKey: 'gpt-4o-mini',
        isDefault: true,
        isEnabled: true,
      },
    });
    const sub0 = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
    const failingTransport: AICompletionTransport = {
      async complete(_req: AICompletionRequest) {
        throw new Error('Simulated 503 OpenAI Outage');
      },
      async testConnection() {
        return { ok: false, latencyMs: 5, error: 'Down' };
      },
    };
    setAITransportForTests(failingTransport);
    const failAiRes = await request(app)
      .post('/api/v1/ai/classify')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .set('X-Workspace-Id', wsId)
      .send({ messageText: 'Pricing inquiry during outage' });
    expect(failAiRes.status).toBeGreaterThanOrEqual(500);
    const subAfterFail = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
    expect(subAfterFail!.creditsRemaining).toBe(sub0!.creditsRemaining);
    setAITransportForTests(new MockAIProviderTransport());

    // 2. OAuth token expiry detection + rotated encrypted access token persistence
    const integ = await prisma.integration.create({
      data: {
        organizationId: orgId,
        workspaceId: wsId,
        provider: 'GMAIL',
        displayName: 'OAuth Refresh Check',
        status: 'CONNECTED',
      },
    });
    const oauthRow = await prisma.oAuthToken.create({
      data: {
        organizationId: orgId,
        integrationId: integ.id,
        encryptedAccessToken: encryptSecret('expired_acc_tok', env.ENCRYPTION_KEY),
        encryptedRefreshToken: encryptSecret('valid_ref_tok', env.ENCRYPTION_KEY),
        expiresAt: new Date(Date.now() - 60_000), // already expired
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'fresh_acc_tok_rotated', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const freshToken = await resolveFreshOAuthAccessToken('GMAIL', oauthRow);
    expect(freshToken).toBe('fresh_acc_tok_rotated');

    // 3. Worker crash (SIGKILL) mid-RUNNING execution -> fresh OS worker recovers on startup
    const wf = await prisma.workflow.create({
      data: {
        organizationId: orgId,
        workspaceId: wsId,
        name: `Crash Recovery Flow ${runId}`,
        triggerType: 'manual',
        status: 'ACTIVE',
        definition: {
          nodes: [
            { nodeKey: 'n1', nodeType: 'trigger', label: 'Start', positionX: 10, positionY: 10, config: {} },
            { nodeKey: 'n2', nodeType: 'comm_notify_team', label: 'Alert', positionX: 200, positionY: 10, config: { title: 'Recovered' } },
          ],
          edges: [{ sourceNodeKey: 'n1', targetNodeKey: 'n2', conditionBranch: 'default' }],
        },
      },
    });
    // Simulate a worker killed via SIGKILL leaving execution stuck RUNNING > 6 minutes
    const stalledExec = await prisma.workflowExecution.create({
      data: {
        organizationId: orgId,
        workspaceId: wsId,
        workflowId: wf.id,
        triggerEvent: 'manual',
        status: 'RUNNING',
        startedAt: new Date(Date.now() - 6 * 60 * 1000),
        triggerData: {},
      },
    });

    const apiRoot = path.resolve(process.cwd());
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: apiRoot,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: env.DATABASE_URL,
        JWT_SECRET: `stg_jwt_${runId}_000000000000000000`,
        JWT_REFRESH_SECRET: `stg_ref_${runId}_000000000000000000`,
        ENCRYPTION_KEY: env.ENCRYPTION_KEY === '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
          ? crypto.randomBytes(32).toString('hex')
          : env.ENCRYPTION_KEY,
        BULLMQ_PREFIX: bullPrefix,
        WORKER_ID: `stg-crash-recovery-${runId}`,
      },
    });

    try {
      let recovered = await prisma.workflowExecution.findUnique({
        where: { id: stalledExec.id },
        include: { nodeExecutions: true },
      });
      for (let i = 0; i < 40 && recovered?.status !== 'COMPLETED'; i++) {
        await new Promise((r) => setTimeout(r, 250));
        recovered = await prisma.workflowExecution.findUnique({
          where: { id: stalledExec.id },
          include: { nodeExecutions: true },
        });
      }
      expect(recovered?.status).toBe('COMPLETED');
      expect(recovered?.nodeExecutions.length).toBe(2);
    } finally {
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGTERM');
      }
    }

    // 4. Simulated Redis unavailability during job dispatch never drops job
    await closeBullMQQueues();
    const prevRedis = env.REDIS_URL;
    (env as { REDIS_URL: string }).REDIS_URL = 'redis://127.0.0.1:6399';
    const fb = await enqueueWorkflowExecutionJob({
      executionId: stalledExec.id,
      organizationId: orgId,
      idempotencySuffix: 'redis_down',
    });
    expect(fb.queued).toBe(false);
    expect(fb.via).toBe('postgres-fallback');
    await closeBullMQQueues();
    (env as { REDIS_URL: string }).REDIS_URL = prevRedis;
  }, 30_000);
});
