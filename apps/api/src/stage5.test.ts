import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { MockAIProviderTransport } from '@neqtra/ai-engine';
import { createApp } from './app.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';
import {
  evaluateConditionGroup,
  redactSensitivePayload,
} from './modules/workflows/condition-evaluator.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdEmails: string[] = [];

describe('Stage 5 — Automation Engine, Branching, Approvals, Delays, Sequences & Isolation', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';

  let tokenB = '';
  let orgB = '';

  let workflowAId = '';
  let leadAId = '';
  let contactOptedOutId = '';

  beforeAll(async () => {
    setAITransportForTests(new MockAIProviderTransport());
    process.env.OPENAI_API_KEY = 'test';

    const emailA = `stage5-a-${runId}@neqtra-test.com`;
    const emailB = `stage5-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Stage5 Owner A',
      organizationName: `Auto Org A ${runId}`,
    });
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Stage5 Owner B',
      organizationName: `Auto Org B ${runId}`,
    });
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;

    const leadRes = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        firstName: 'Dana',
        lastName: 'Kim',
        email: `dana-${runId}@acme.io`,
        score: 85,
      });
    leadAId = leadRes.body.data.id;

    const optOutContact = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA,
        firstName: 'Unsub',
        email: `unsub-${runId}@acme.io`,
        optedOut: true,
      },
    });
    contactOptedOutId = optOutContact.id;
  });

  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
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

  it('Condition evaluator handles nested AND/OR operators & redacts secrets from logs', () => {
    const matched = evaluateConditionGroup(
      {
        logic: 'AND',
        rules: [
          { field: 'trigger.score', operator: 'gte', value: 80 },
          {
            logic: 'OR',
            rules: [
              { field: 'trigger.email', operator: 'contains', value: '@acme.io' },
              { field: 'trigger.vip', operator: 'is_true' },
            ],
          },
        ],
      },
      { trigger: { score: 85, email: 'dana@acme.io', vip: false } }
    );
    expect(matched).toBe(true);

    const redacted = redactSensitivePayload({
      leadId: '123',
      apiKey: 'sk-secret',
      nested: { authorization: 'Bearer xyz', ok: true },
    }) as Record<string, unknown>;
    expect(redacted.apiKey).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).authorization).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).ok).toBe(true);
  });

  it('Lists 15 templates, clones, publishes immutable version, and executes conditional DAG with idempotency', async () => {
    const tpls = await authA(request(app).get('/api/v1/workflows/templates'));
    expect(tpls.status).toBe(200);
    expect(tpls.body.data).toHaveLength(15);

    const cloned = await authA(
      request(app).post('/api/v1/workflows/templates/new-lead-ai-qualify-assign/clone')
    );
    expect(cloned.status).toBe(201);
    workflowAId = cloned.body.data.id;

    // Publish immutable v1
    const pub = await authA(request(app).post(`/api/v1/workflows/${workflowAId}/publish`));
    expect(pub.status).toBe(201);
    expect(pub.body.data.version.versionNumber).toBe(1);

    // Execute hot branch (score >= 80 -> adds note to leadAId)
    const idemKey = `wf-idem-${runId}`;
    const exec1 = await authA(request(app).post(`/api/v1/workflows/${workflowAId}/execute`)).send({
      triggerData: { leadId: leadAId, score: 85, apiKey: 'should-be-redacted' },
      idempotencyKey: idemKey,
      syncWait: true,
    });
    expect(exec1.status).toBe(201);
    expect(exec1.body.data.status).toBe('COMPLETED');
    expect(exec1.body.data.triggerData.apiKey).toBe('[REDACTED]');
    expect(
      exec1.body.data.nodeExecutions.some((n: { nodeKey: string }) => n.nodeKey === 'crm_1')
    ).toBe(true);

    // Duplicate idempotency key returns existing execution without re-running
    const execDup = await authA(request(app).post(`/api/v1/workflows/${workflowAId}/execute`)).send({
      triggerData: { leadId: leadAId, score: 85 },
      idempotencyKey: idemKey,
      syncWait: true,
    });
    expect(execDup.status).toBe(200);
    expect(execDup.body.data.id).toBe(exec1.body.data.id);

    // Execute nurture branch (score < 80 -> creates in-app notification)
    const execFalse = await authA(
      request(app).post(`/api/v1/workflows/${workflowAId}/execute`)
    ).send({
      triggerData: { leadId: leadAId, score: 40 },
      syncWait: true,
    });
    expect(execFalse.status).toBe(201);
    expect(
      execFalse.body.data.nodeExecutions.some((n: { nodeKey: string }) => n.nodeKey === 'notify_1')
    ).toBe(true);

    // Verify real notification created
    const notifs = await authA(request(app).get('/api/v1/notifications'));
    expect(notifs.status).toBe(200);
    expect(notifs.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it('Human-in-the-loop approval gate pauses execution and resumes cleanly on approval', async () => {
    const cloned = await authA(
      request(app).post('/api/v1/workflows/templates/incoming-email-ai-reply-approval/clone')
    );
    const wfId = cloned.body.data.id;
    await authA(request(app).post(`/api/v1/workflows/${wfId}/publish`));

    const run = await authA(request(app).post(`/api/v1/workflows/${wfId}/execute`)).send({
      triggerData: { messageText: 'Can we book a demo next Tuesday?' },
      syncWait: true,
    });
    expect(run.status).toBe(201);
    expect(run.body.data.status).toBe('AWAITING_APPROVAL');
    expect(run.body.data.approvals).toHaveLength(1);
    const approvalId = run.body.data.approvals[0].id;

    // Approve -> resumes execution along approved branch to COMPLETED
    const approved = await authA(
      request(app).post(`/api/v1/workflows/approvals/${approvalId}/approve`)
    ).send({ comment: 'Looks great!' });
    expect(approved.status).toBe(200);

    const detail = await authA(request(app).get(`/api/v1/workflows/executions/${run.body.data.id}`));
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe('COMPLETED');
  });

  it('Persistent Delay node pauses execution in WAITING and persists WorkflowSchedule', async () => {
    const cloned = await authA(
      request(app).post('/api/v1/workflows/templates/lead-no-reply-followup-delay/clone')
    );
    const wfId = cloned.body.data.id;
    const run = await authA(request(app).post(`/api/v1/workflows/${wfId}/execute`)).send({
      triggerData: { leadId: leadAId },
      syncWait: true,
    });
    expect(run.status).toBe(201);
    expect(run.body.data.status).toBe('WAITING');
    expect(run.body.data.schedules).toHaveLength(1);
  });

  it('Sales Sequence enforces opt-out suppression (422) & strict cross-tenant isolation', async () => {
    const seqRes = await authA(request(app).post('/api/v1/workflows/sequences')).send({
      name: 'Outbound Follow-up Sequence',
      steps: [
        { delayDays: 0, channel: 'email', subject: 'Intro', bodyTemplate: 'Hello from Neqtra AI!' },
      ],
    });
    expect(seqRes.status).toBe(201);
    const seqId = seqRes.body.data.id;

    // Opted-out contact MUST be rejected
    const blocked = await authA(
      request(app).post(`/api/v1/workflows/sequences/${seqId}/enroll`)
    ).send({ contactId: contactOptedOutId });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('CONTACT_OPTED_OUT');

    // Cross-tenant isolation: Tenant B cannot read or delete Tenant A's workflow
    expect((await authB(request(app).get(`/api/v1/workflows/${workflowAId}`))).status).toBe(404);
    expect((await authB(request(app).delete(`/api/v1/workflows/${workflowAId}`))).status).toBe(404);
  });
});
