import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma, type Prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { executeWorkflowRun } from './modules/workflows/engine.js';
import { leadHappened, messageArrived, startDailyWorkflows } from './modules/workflows/events.js';
import { runWorkerRecoveryTick } from './workers/scheduler.js';
import { processDueSequenceSteps } from './modules/workflows/sequence-runner.js';
import { evaluateOrganizationTrial } from './modules/billing/trial-lifecycle.service.js';
import { byoSipTrunkAdapter } from './modules/dialer/telephony-provider.adapter.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const DAY = 86_400_000;

interface Person {
  id: string;
  email: string;
  token: string;
  orgId: string;
  workspaceId: string;
}
const people: Person[] = [];

async function register(name: string): Promise<Person> {
  const email = `${name}-${runId}@neqtra-test.com`;
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: 'StrongPassword123!', fullName: `Test ${name}`, organizationName: `${name} ${runId}` });
  expect(res.status).toBe(201);
  const member = await prisma.organizationMember.findFirstOrThrow({
    where: { userId: res.body.data.user.id },
    include: { organization: { include: { workspaces: true } } },
  });
  const person = {
    id: member.userId,
    email,
    token: res.body.data.accessToken as string,
    orgId: member.organizationId,
    workspaceId: member.organization.workspaces[0].id,
  };
  people.push(person);
  return person;
}

const as = (p: Person) => ({
  Authorization: `Bearer ${p.token}`,
  'X-Organization-Id': p.orgId,
  'X-Workspace-Id': p.workspaceId,
});
const post = (p: Person, path: string, body: object = {}) =>
  request(app).post(`/api/v1${path}`).set(as(p)).send(body);

describe('Workflows, calls, Razorpay and support', () => {
  let root: Person;
  let owner: Person;
  let other: Person;

  beforeAll(async () => {
    root = await register('ops-root');
    await prisma.user.update({ where: { id: root.id }, data: { isPlatformAdmin: true, adminPermissions: ['*'] } });
    owner = await register('ops-owner');
    other = await register('ops-other');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await prisma.platformSetting.deleteMany({ where: { key: 'outbound_calls_stopped' } });
    await prisma.organization.deleteMany({ where: { id: { in: people.map((p) => p.orgId) } } });
    await prisma.user.deleteMany({ where: { id: { in: people.map((p) => p.id) } } });
    await prisma.plan.deleteMany({ where: { code: `inr_${runId}` } });
  });

  describe('workflow runs', () => {
    const node = (nodeKey: string, nodeType: string, config: object = {}) => ({ nodeKey, nodeType, label: nodeKey, config });
    const edge = (sourceNodeKey: string, targetNodeKey: string, conditionBranch?: string) => ({
      sourceNodeKey,
      targetNodeKey,
      conditionBranch,
    });
    const makeWorkflow = (person: Person, definition: object) =>
      prisma.workflow.create({
        data: {
          organizationId: person.orgId,
          workspaceId: person.workspaceId,
          name: 'Ops',
          triggerType: 'MANUAL',
          definition: definition as Prisma.InputJsonValue,
        },
      });
    const makeRun = (workflowId: string, data: Partial<Prisma.WorkflowExecutionUncheckedCreateInput> = {}) =>
      prisma.workflowExecution.create({
        data: { organizationId: owner.orgId, workspaceId: owner.workspaceId, workflowId, status: 'PENDING', ...data },
      });
    const simple = { nodes: [node('t', 'trigger')], edges: [] };
    const approval = {
      nodes: [node('t', 'trigger'), node('a', 'request_approval'), node('yes', 'comm_notify_team'), node('no', 'comm_notify_team')],
      edges: [edge('t', 'a'), edge('a', 'no', 'rejected'), edge('a', 'yes', 'approved')],
    };

    it('retries failed runs only', async () => {
      const wf = await makeWorkflow(owner, simple);
      const retry = async (status: 'COMPLETED' | 'WAITING' | 'FAILED') =>
        (await post(owner, `/workflows/executions/${(await makeRun(wf.id, { status })).id}/retry`)).status;
      expect(await retry('COMPLETED')).toBe(409);
      expect(await retry('WAITING')).toBe(409);
      expect(await retry('FAILED')).toBe(200);
    });

    it('stays on the branch it took when it continues', async () => {
      const wf = await makeWorkflow(owner, {
        nodes: [
          node('t', 'trigger'),
          node('c', 'condition', { rules: [{ field: 'trigger.x', operator: 'equals', value: 'nope' }] }),
          node('yes', 'comm_notify_team'),
          node('no', 'comm_notify_team'),
        ],
        edges: [edge('t', 'c'), edge('c', 'yes', 'true'), edge('c', 'no', 'false')],
      });
      const run = await makeRun(wf.id);
      await prisma.workflowNodeExecution.createMany({
        data: [
          { executionId: run.id, nodeKey: 't', nodeType: 'trigger', label: 't', status: 'COMPLETED' },
          { executionId: run.id, nodeKey: 'c', nodeType: 'condition', label: 'c', status: 'COMPLETED', outputData: { branch: 'false' } },
        ],
      });
      await executeWorkflowRun({ executionId: run.id });
      const done = await prisma.workflowNodeExecution.findMany({ where: { executionId: run.id } });
      expect(done.map((n) => n.nodeKey).sort()).toEqual(['c', 'no', 't']);
    });

    it('decides an approval once, and cancelling withdraws it', async () => {
      const wf = await makeWorkflow(owner, approval);
      const run = await makeRun(wf.id);
      await executeWorkflowRun({ executionId: run.id });
      const pending = await prisma.workflowApproval.findFirstOrThrow({ where: { executionId: run.id } });
      const answers = await Promise.all([
        post(owner, `/workflows/approvals/${pending.id}/approve`),
        post(owner, `/workflows/approvals/${pending.id}/reject`),
      ]);
      expect(answers.filter((r) => r.status === 200)).toHaveLength(1);
      const keys = (await prisma.workflowNodeExecution.findMany({ where: { executionId: run.id } })).map((n) => n.nodeKey);
      expect(keys.filter((k) => k === 'yes' || k === 'no')).toHaveLength(1);

      const second = await makeRun(wf.id);
      await executeWorkflowRun({ executionId: second.id });
      expect((await post(owner, `/workflows/executions/${second.id}/cancel`)).status).toBe(200);
      expect((await post(owner, `/workflows/executions/${second.id}/cancel`)).status).toBe(409);
      const left = await prisma.workflowApproval.count({ where: { executionId: second.id, status: 'PENDING' } });
      expect(left).toBe(0);
    });

    it('never returns the run of another business for the same key', async () => {
      const [mine, theirs] = [await makeWorkflow(owner, simple), await makeWorkflow(other, simple)];
      const body = { idempotencyKey: `same-${runId}`, triggerData: {}, syncWait: true };
      const a = await post(owner, `/workflows/${mine.id}/execute`, body);
      const again = await post(owner, `/workflows/${mine.id}/execute`, body);
      const b = await post(other, `/workflows/${theirs.id}/execute`, body);
      expect(again.body.data.id).toBe(a.body.data.id);
      expect(b.body.data.id).not.toBe(a.body.data.id);
      expect(b.body.data.workflowId).toBe(theirs.id);
    });
  });

  describe('workflows that start by themselves', () => {
    const note = (triggerType: string, extra: object = {}) =>
      prisma.workflow.create({
        data: {
          organizationId: other.orgId,
          workspaceId: other.workspaceId,
          createdById: other.id,
          name: `Auto ${triggerType}`,
          status: 'ACTIVE',
          triggerType,
          definition: {
            nodes: [
              { nodeKey: 't', nodeType: 'trigger', label: 't', config: {} },
              { nodeKey: 'n', nodeType: 'crm_add_note', label: 'n', config: { content: `note ${triggerType}` } },
            ],
            edges: [{ sourceNodeKey: 't', targetNodeKey: 'n' }],
          },
          ...extra,
        },
      });
    const runsOf = (workflowId: string) => prisma.workflowExecution.findMany({ where: { workflowId } });
    let leadId = '';

    it('starts once for a new lead, writes the note, and leaves drafts and other businesses alone', async () => {
      const active = await note('lead.created');
      const draft = await note('lead.created', { status: 'DRAFT' });
      const foreign = await note('lead.created', { organizationId: owner.orgId, workspaceId: owner.workspaceId });
      const lead = await post(other, '/leads', { firstName: 'Auto', email: `auto-${runId}@acme.io` });
      expect(lead.status).toBe(201);
      leadId = lead.body.data.id;
      await Promise.all([leadHappened(leadId, 'lead.created'), leadHappened(leadId, 'lead.created')]);

      const runs = await runsOf(active.id);
      expect(runs).toHaveLength(1);
      expect(runs[0].triggerData).toMatchObject({ leadId, email: `auto-${runId}@acme.io` });
      expect(await runsOf(draft.id)).toHaveLength(0);
      expect(await runsOf(foreign.id)).toHaveLength(0);
      await executeWorkflowRun({ executionId: runs[0].id });
      const written = await prisma.internalNote.findFirstOrThrow({ where: { leadId } });
      expect(written).toMatchObject({ authorId: other.id, content: 'note lead.created' });
    });

    it('starts for a new customer message, but not for mail from before the mailbox was connected', async () => {
      const wf = await note('email.received');
      const lead = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
      const conversation = await prisma.conversation.create({
        data: { organizationId: other.orgId, workspaceId: other.workspaceId, contactId: lead.contactId, channel: 'email' },
      });
      const message = await prisma.message.create({
        data: { organizationId: other.orgId, conversationId: conversation.id, senderType: 'CONTACT', direction: 'INBOUND', bodyText: 'Hello', receivedAt: new Date() },
      });
      await messageArrived(message.id, new Date(Date.now() + 1000));
      expect(await runsOf(wf.id)).toHaveLength(0);
      await messageArrived(message.id);
      expect((await runsOf(wf.id))[0].triggerData).toMatchObject({ leadId, messageText: 'Hello', channel: 'email' });
    });

    it('starts daily workflows once a day', async () => {
      const wf = await note('schedule.daily');
      await startDailyWorkflows();
      await startDailyWorkflows();
      expect(await runsOf(wf.id)).toHaveLength(1);
    });

    it('stops at the monthly limit of the plan and says so', async () => {
      const wf = await note('lead.updated');
      const plan = await prisma.plan.create({
        data: { code: `tiny_${runId}`, name: 'Tiny', monthlyPriceCents: 0, yearlyPriceCents: 0, monthlyExecutions: 1, features: {} },
      });
      const { planId } = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: other.orgId } });
      const usePlan = (id: string) =>
        prisma.subscription.update({ where: { organizationId: other.orgId }, data: { planId: id } });
      await usePlan(plan.id);
      await leadHappened(leadId, 'lead.updated');
      const manual = await post(other, `/workflows/${wf.id}/execute`);
      await usePlan(planId);
      await prisma.plan.delete({ where: { id: plan.id } });
      expect(await runsOf(wf.id)).toHaveLength(0);
      expect(manual.status).toBe(403);
      expect(
        await prisma.notification.count({ where: { userId: other.id, title: { contains: 'stopped for this month' } } })
      ).toBe(1);
    });

    it('continues after a wait exactly once', async () => {
      const wf = await prisma.workflow.create({
        data: {
          organizationId: other.orgId,
          workspaceId: other.workspaceId,
          name: 'Wait',
          triggerType: 'MANUAL',
          definition: {
            nodes: [
              { nodeKey: 'd', nodeType: 'delay', label: 'd', config: { durationMinutes: 60 } },
              { nodeKey: 'n', nodeType: 'comm_notify_team', label: 'n', config: { title: `Waited ${runId}` } },
            ],
            edges: [{ sourceNodeKey: 'd', targetNodeKey: 'n' }],
          },
        },
      });
      const run = await prisma.workflowExecution.create({
        data: { organizationId: other.orgId, workspaceId: other.workspaceId, workflowId: wf.id, startedAt: new Date(Date.now() - DAY) },
      });
      await executeWorkflowRun({ executionId: run.id });
      await prisma.workflowSchedule.updateMany({ where: { executionId: run.id }, data: { resumeAt: new Date() } });
      const tick = () => runWorkerRecoveryTick({ organizationId: other.orgId });
      await Promise.all([tick(), tick(), tick()]);
      expect((await runsOf(wf.id))[0].status).toBe('COMPLETED');
      expect(await prisma.notification.count({ where: { userId: other.id, title: `Waited ${runId}` } })).toBe(1);
      const nodes = await prisma.workflowNodeExecution.findMany({ where: { executionId: run.id } });
      expect(nodes.map((n) => n.status)).toEqual(['COMPLETED', 'COMPLETED']);
    });
  });

  it('tells webhooks about new leads, and counts copied agents against the plan', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const created = await post(other, '/webhooks', { url: 'https://example.com/hook' });
    expect(created.body.data.signingSecret).toMatch(/^whsec_/);
    await prisma.webhookEndpoint.update({
      where: { id: created.body.data.endpoint.id },
      data: { url: 'http://127.0.0.1:9/unreachable', subscribedEvents: ['lead.created'] },
    });
    const lead = await prisma.lead.findFirstOrThrow({ where: { organizationId: other.orgId } });
    await leadHappened(lead.id, 'lead.created');
    const deliveries = await prisma.webhookDelivery.findMany({ where: { organizationId: other.orgId } });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ eventType: 'lead.created', success: false });
    expect(deliveries[0].payload).toMatchObject({ event: 'lead.created', data: { leadId: lead.id } });
    await prisma.webhookEndpoint.deleteMany({ where: { organizationId: other.orgId } });

    const plan = await prisma.plan.findUniqueOrThrow({ where: { code: 'starter' } });
    await prisma.subscription.update({ where: { organizationId: other.orgId }, data: { planId: plan.id } });
    const agent = { organizationId: other.orgId, workspaceId: other.workspaceId, type: 'SALES_REPLY' as const };
    const first = await prisma.aIAgent.create({ data: { ...agent, name: 'One' } });
    await prisma.aIAgent.createMany({ data: Array.from({ length: plan.maxAgents - 1 }, (_, i) => ({ ...agent, name: `A${i}` })) });
    expect((await post(other, `/ai/agents/${first.id}/duplicate`)).status).toBe(403);
  });

  it('finds an answer in a large knowledge base', async () => {
    const scope = { organizationId: other.orgId };
    await prisma.knowledgeDocument.create({
      data: {
        ...scope, workspaceId: other.workspaceId, title: 'Big', sourceType: 'manual', status: 'READY', chunkCount: 600,
        chunks: {
          create: Array.from({ length: 600 }, (_, i) => ({
            ...scope, chunkIndex: i, tokenCount: 5,
            content: i === 599 ? 'The zanzibar warranty lasts nine years' : `Filler passage number ${i}`,
          })),
        },
      },
    });
    const res = await post(other, '/knowledge/retrieve', { query: 'zanzibar warranty', topK: 1 });
    expect(res.body.data[0].excerpt).toContain('nine years');
  });

  it('runs a follow-up step once when two runs start together', async () => {
    const scope = { organizationId: owner.orgId, workspaceId: owner.workspaceId };
    const contact = await prisma.contact.create({ data: { ...scope, firstName: 'Seq', email: `seq-${runId}@acme.io` } });
    const step = (stepOrder: number) => ({ stepOrder, delayDays: 0, channel: 'linkedin', bodyTemplate: `Step ${stepOrder}` });
    const sequence = await prisma.workflowSequence.create({
      data: { ...scope, name: 'Together', status: 'ACTIVE', steps: { create: [step(0), { ...step(1), delayDays: 3 }] } },
    });
    const wrongLead = await post(owner, `/workflows/sequences/${sequence.id}/enroll`, {
      contactId: contact.id,
      leadId: crypto.randomUUID(),
    });
    expect(wrongLead.status).toBe(404);
    const enrolled = await post(owner, `/workflows/sequences/${sequence.id}/enroll`, { contactId: contact.id });
    expect(enrolled.status).toBe(201);
    const run = () => processDueSequenceSteps({ ...scope, actorUserId: null, sequenceId: sequence.id });
    await Promise.all([run(), run(), run()]);
    expect(await prisma.message.count({ where: { conversation: { contactId: contact.id } } })).toBe(1);
    expect((await prisma.workflowEnrollment.findUniqueOrThrow({ where: { id: enrolled.body.data.id } })).currentStep).toBe(1);
  });

  describe('calls', () => {
    it('stops outbound calls for everyone, also without a calling policy', async () => {
      vi.stubEnv('VOICE_OUTBOUND_ENABLED', 'true');
      const emergency = (action: string) => post(root, '/admin/telephony/emergency', { action, reason: 'test stop' });
      const call = () =>
        byoSipTrunkAdapter
          .initiateCall({ callSessionId: 'x', toNumber: '+14155550100', fromNumber: '+14155550101', maxDurationSec: 60 } as never)
          .then(() => 'placed', (err: { code: string }) => err.code);
      expect((await emergency('DISABLE_ALL_OUTBOUND')).status).toBe(200);
      expect(await call()).toBe('VOICE_OUTBOUND_DISABLED');
      expect((await emergency('ENABLE_ALL_OUTBOUND')).status).toBe(200);
      expect(await call()).not.toBe('VOICE_OUTBOUND_DISABLED');
    });

    it('does not report a call as ended while it goes on', async () => {
      const call = await prisma.callSession.create({
        data: {
          organizationId: owner.orgId,
          workspaceId: owner.workspaceId,
          direction: 'OUTBOUND',
          mode: 'AI_VOICE',
          fromNumber: '+14155550101',
          toNumber: '+14155550100',
          status: 'IN_PROGRESS',
          providerCallId: `run_${runId}`,
          providerName: 'dograh',
        },
      });
      expect((await post(owner, `/dialer/calls/${call.id}/cancel`)).status).toBe(422);
      expect(
        (await post(root, '/admin/telephony/emergency', { action: 'TERMINATE_ACTIVE_CALL', reason: 'test', targetId: call.id })).status
      ).toBe(422);
      expect((await prisma.callSession.findUniqueOrThrow({ where: { id: call.id } })).status).toBe('IN_PROGRESS');
    });
  });

  describe('Razorpay', () => {
    const secret = 'rzp_secret';
    const planCode = `inr_${runId}`;
    const paid = (paymentId: string) => {
      const payload = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: paymentId, amount: 399900, currency: 'INR', notes: { organizationId: owner.orgId, planCode } } } },
      });
      return request(app)
        .post('/api/v1/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-event-id', paymentId)
        .set('x-razorpay-signature', crypto.createHmac('sha256', secret).update(payload).digest('hex'))
        .send(payload);
    };
    const subscription = () => prisma.subscription.findUniqueOrThrow({ where: { organizationId: owner.orgId } });
    const daysLeft = async () => Math.round(((await subscription()).currentPeriodEnd.getTime() - Date.now()) / DAY);
    const endPeriod = () =>
      prisma.subscription.update({ where: { organizationId: owner.orgId }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });

    it('sells a rupee plan by the month and ends it when nobody pays again', async () => {
      vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', secret);
      vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_public');
      vi.stubEnv('RAZORPAY_KEY_SECRET', 'rzp_private');
      vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 'order_1', amount: 399900, currency: 'INR' })));
      const created = await post(root, '/admin/plans', {
        code: planCode, name: 'Rupee', monthlyPriceCents: 399900, yearlyPriceCents: 3999000, currency: 'INR',
      });
      expect(created.body.data.currency).toBe('INR');

      const order = await post(owner, '/billing/checkout', { planCode, provider: 'RAZORPAY' });
      expect(order.body.data).toMatchObject({ keyId: 'rzp_public', orderId: 'order_1', currency: 'INR' });
      expect(JSON.stringify(order.body)).not.toContain('rzp_private');

      expect((await paid(`pay_1_${runId}`)).status).toBe(201);
      expect(await subscription()).toMatchObject({ status: 'ACTIVE', provider: 'RAZORPAY' });
      expect(await daysLeft()).toBe(30);
      await paid(`pay_2_${runId}`);
      expect(await daysLeft()).toBe(60);

      await endPeriod();
      const grace = await evaluateOrganizationTrial(owner.orgId);
      expect(grace).toMatchObject({ status: 'PAST_DUE', trialExpired: false });
      await paid(`pay_3_${runId}`);
      expect(await daysLeft()).toBe(30);

      expect((await post(owner, '/billing/cancel')).status).toBe(200);
      expect((await subscription()).status).toBe('ACTIVE');
      await endPeriod();
      await evaluateOrganizationTrial(owner.orgId);
      expect((await subscription()).status).toBe('CANCELLED');
    });
  });

  it('leaves plans that were given away out of the revenue estimate', async () => {
    const mrr = async () =>
      (await request(app).get('/api/v1/admin/billing').set(as(root))).body.data.summary.estimatedMrrCents as number;
    const plan = await prisma.plan.findUniqueOrThrow({ where: { code: 'growth' } });
    const set = (provider: 'MANUAL' | 'STRIPE') =>
      prisma.subscription.update({ where: { organizationId: other.orgId }, data: { status: 'ACTIVE', provider, planId: plan.id } });
    await set('MANUAL');
    const free = await mrr();
    await set('STRIPE');
    expect((await mrr()) - free).toBe(plan.monthlyPriceCents);
  });

  it('lets customers ask for help and read the answer, and nothing else', async () => {
    const opened = await post(owner, '/support/tickets', { subject: 'Inbox is empty', description: 'No mail since noon' });
    expect(opened.status).toBe(201);
    const id = opened.body.data.id;
    const answer = await request(app)
      .patch(`/api/v1/admin/support/tickets/${id}`)
      .set(as(root))
      .send({ status: 'WAITING_CUSTOMER', internalNotes: 'secret note', resolutionNotes: 'Please reconnect Gmail' });
    expect(answer.status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: owner.id, title: { contains: 'Inbox is empty' } } })).toBe(1);

    const list = async (p: Person) => (await request(app).get('/api/v1/support/tickets').set(as(p)).expect(200)).body;
    const mine = await list(owner);
    expect(mine.data[0]).toMatchObject({ id, status: 'WAITING_CUSTOMER', resolutionNotes: 'Please reconnect Gmail' });
    expect(JSON.stringify(mine)).not.toContain('secret note');
    expect((await list(other)).data).toEqual([]);

    expect((await post(other, `/support/tickets/${id}/reply`, { message: 'hi' })).status).toBe(404);
    const reply = await post(owner, `/support/tickets/${id}/reply`, { message: 'That worked' });
    expect(reply.body.data.status).toBe('OPEN');
    expect(reply.body.data.description).toContain('No mail since noon');
    expect(reply.body.data.description).toContain('That worked');
  });

  it('refuses unknown inbox and studio filters', async () => {
    for (const path of ['/conversations?status=NOPE', '/admin/studio/configs?domain=NOPE', '/admin/studio/configs?scopeType=NOPE']) {
      expect((await request(app).get(`/api/v1${path}`).set(as(root))).status, path).toBe(400);
    }
  });
});
