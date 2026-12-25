import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { queueForApproval } from './modules/ai/reply.service.js';
import { notifyMembers } from './modules/notifications/notify.js';
import { executeWorkflowRun } from './modules/workflows/engine.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

describe('In-app alerts', () => {
  const people: Array<{ token: string; id: string; org: string; ws: string }> = [];
  let org = '';
  let ws = '';
  let contactId = '';

  const as = (who: number, req: request.Test) =>
    req
      .set('Authorization', `Bearer ${people[who].token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);
  const alerts = async (who: number) =>
    (await as(who, request(app).get('/api/v1/notifications'))).body.data as Array<{
      id: string;
      type: string;
      title: string;
      body: string;
      linkUrl: string;
      workspaceId: string;
      readAt: string | null;
    }>;
  const conversation = () =>
    prisma.conversation.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        contactId,
        channel: 'EMAIL',
        subject: 'Quote',
      } as Prisma.ConversationUncheckedCreateInput,
    });

  beforeAll(async () => {
    for (const name of ['owner', 'mate']) {
      const reg = await request(app).post('/api/v1/auth/register').send({
        email: `alerts-${name}-${runId}@neqtra-test.com`,
        password: 'StrongPassword123!',
        fullName: name,
        organizationName: `${name} ${runId}`,
      });
      const { user, accessToken } = reg.body.data;
      const [own] = user.organizations;
      people.push({ token: accessToken, id: user.id, org: own.id, ws: own.workspaces[0].id });
    }
    ({ org, ws } = people[0]);
    await prisma.organizationMember.create({
      data: { organizationId: org, userId: people[1].id, role: 'SALES_MANAGER' },
    });
    const contact = await prisma.contact.create({
      data: { organizationId: org, workspaceId: ws, firstName: 'Ana', email: `ana-${runId}@example.org` },
    });
    contactId = contact.id;
  });
  beforeEach(async () => {
    await prisma.notification.deleteMany({ where: { organizationId: org } });
  });
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: people.map((p) => p.org) } } });
    await prisma.user.deleteMany({ where: { id: { in: people.map((p) => p.id) } } });
    await prisma.$disconnect();
  });

  it('tells people about work they are given, not about what they take themselves', async () => {
    const { id } = await conversation();
    const assign = (who: number) =>
      as(0, request(app).post(`/api/v1/conversations/${id}/assign`)).send({
        assignedToId: people[who].id,
      });
    expect((await assign(1)).status).toBe(200);
    await assign(1);
    expect(await alerts(1)).toMatchObject([
      { type: 'TEAM', linkUrl: `/app/inbox?conversation=${id}`, workspaceId: ws },
    ]);
    await assign(0);
    expect(await alerts(0)).toHaveLength(0);

    const lead = await as(0, request(app).post('/api/v1/leads')).send({
      firstName: 'Bo',
      email: `bo-${runId}@example.org`,
      ownerId: people[1].id,
    });
    expect(lead.status).toBe(201);
    const leadId = lead.body.data.id;
    const [newest] = await alerts(1);
    expect(newest).toMatchObject({ body: 'Bo', linkUrl: `/app/leads/${leadId}` });
    // Already theirs
    await as(0, request(app).post('/api/v1/leads/bulk')).send({
      leadIds: [leadId],
      ownerId: people[1].id,
    });
    expect(await alerts(1)).toHaveLength(2);
    expect(await alerts(0)).toHaveLength(0);
  });

  it('clears the approval alert once anyone handles it, and alerts again for a new draft', async () => {
    const { id } = await conversation();
    const draft = async () => {
      const approval = await queueForApproval({
        organizationId: org,
        workspaceId: ws,
        conversationId: id,
        agentId: null,
        proposedReply: 'Hi',
        proposal: null,
      });
      await notifyMembers({
        organizationId: org,
        workspaceId: ws,
        permission: 'inbox:approve',
        type: 'APPROVAL',
        title: 'Approve?',
        body: 'Hi',
        linkUrl: '/app/agents?tab=approvals',
        dedupeKey: `approval_${id}`,
      });
      return approval;
    };
    const unread = async (who: number) => (await alerts(who)).filter((n) => !n.readAt).length;
    await draft();
    const second = await draft();
    expect([await unread(0), await unread(1)]).toEqual([1, 1]);
    expect(await alerts(0)).toHaveLength(2);
    const res = await as(1, request(app).post(`/api/v1/ai/approvals/${second.id}/reject`)).send({});
    expect(res.status).toBe(200);
    expect([await unread(0), await unread(1)]).toEqual([0, 0]);
  });

  it('reports a workflow that stops, once a day', async () => {
    const workflow = await prisma.workflow.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        name: 'Broken one',
        triggerType: 'manual',
        definition: {
          nodes: [
            {
              nodeKey: 'lead',
              nodeType: 'crm_add_note',
              name: 'Note',
              config: {},
            },
          ],
          edges: [],
        },
      } as Prisma.WorkflowUncheckedCreateInput,
    });
    for (let i = 0; i < 2; i += 1) {
      const run = await prisma.workflowExecution.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          workflowId: workflow.id,
          // Not an id, so looking it up fails
          triggerData: { leadId: 'nonsense' },
        },
      });
      await executeWorkflowRun({ executionId: run.id, actorId: people[0].id });
      const { status } = await prisma.workflowExecution.findUniqueOrThrow({ where: { id: run.id } });
      expect(status).toBe('FAILED');
    }
    expect(await alerts(0)).toMatchObject([
      { type: 'PROBLEM', title: 'Workflow stopped: Broken one' },
    ]);
    expect((await alerts(0))[0].body).not.toContain('prisma');
  });

  it('warns only who pays when a payment fails, until it goes through', async () => {
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test_stripe_secret');
    const pay = async (type: string) => {
      const body = {
        id: `evt_${type}_${runId}`,
        type,
        data: { object: { id: `in_${type}_${runId}`, metadata: { organizationId: org } } },
      };
      const ts = Math.floor(Date.now() / 1000);
      const secret = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_test_stripe_secret';
      const sig = crypto
        .createHmac('sha256', secret)
        .update(`${ts}.${JSON.stringify(body)}`)
        .digest('hex');
      const res = await request(app)
        .post('/api/v1/billing/webhooks/stripe')
        .set('stripe-signature', `t=${ts},v1=${sig}`)
        .send(body);
      expect(res.status).toBe(201);
    };
    await pay('invoice.payment_failed');
    expect(await alerts(0)).toMatchObject([{ type: 'PROBLEM', linkUrl: '/app/billing', readAt: null }]);
    expect(await alerts(1)).toHaveLength(0);
    await pay('invoice.paid');
    expect((await alerts(0))[0].readAt).not.toBeNull();
  });

  it('never breaks the work it reports on', async () => {
    const told = await notifyMembers({
      organizationId: 'not-an-id',
      workspaceId: null,
      type: 'PROBLEM',
      title: 'x',
      body: 'x',
      linkUrl: '/app',
    });
    expect(told).toBe(0);
  });
});
