import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma, type Prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const DAY = 24 * 60 * 60 * 1000;

describe('Workspace dashboard', () => {
  let token = '';
  let org = '';
  let ws = '';
  let otherWs = '';
  let userId = '';
  let n = 0;

  const call = (req: request.Test, workspace: string | null = ws) => {
    const r = req.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', org);
    return workspace ? r.set('X-Workspace-Id', workspace) : r;
  };
  const dashboard = async (query = '', workspace: string | null = ws) => {
    const res = await call(request(app).get(`/api/v1/analytics/dashboard${query}`), workspace);
    expect(res.status).toBe(200);
    return res.body.data;
  };
  const contact = (workspaceId = ws) =>
    prisma.contact.create({
      data: { organizationId: org, workspaceId, firstName: `C${++n}`, email: `c${n}-${runId}@x.com` },
    });
  const lead = async (data: Partial<Prisma.LeadUncheckedCreateInput> = {}) =>
    prisma.lead.create({
      data: { organizationId: org, workspaceId: ws, contactId: (await contact()).id, ...data },
    });
  const thread = async (data: Partial<Prisma.ConversationUncheckedCreateInput> = {}) =>
    prisma.conversation.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        contactId: (await contact()).id,
        lastMessageAt: new Date(),
        ...data,
      },
    });
  const aiReply = (conversationId: string, data: Partial<Prisma.MessageUncheckedCreateInput> = {}) =>
    prisma.message.create({
      data: {
        organizationId: org,
        conversationId,
        senderType: 'AI_AGENT',
        direction: 'OUTBOUND',
        bodyText: 'hi',
        ...data,
      },
    });

  beforeAll(async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `dash-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: 'Dash Owner',
      organizationName: `Dash ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
    otherWs = (
      await prisma.workspace.create({
        data: { organizationId: org, name: 'Second', slug: `second-${runId}` },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('starts at zero', async () => {
    const d = await dashboard();
    expect(d).toMatchObject({
      totalLeads: 0,
      totalConversations: 0,
      aiRepliesSent: 0,
      repliesDrafted: 0,
      conversionRate: 0,
      recentConversations: [],
    });
  });

  it('counts the calls the receptionist answered, without misdials or other workspaces', async () => {
    const answered = async (durationSec: number, summary?: { detectedIntent: string; callbackRequested: boolean }, data = {}) => {
      const scope = { organizationId: org, workspaceId: ws };
      const made = await prisma.callSession.create({
        data: { ...scope, direction: 'INBOUND', mode: 'AI_VOICE', fromNumber: '+911', toNumber: '+912', providerName: 'DOGRAH_AI', providerCallId: `d-${++n}-${runId}`, startedAt: new Date(), durationSec, ...data },
      });
      if (summary) await prisma.callSummary.create({ data: { ...scope, callSessionId: made.id, summaryText: 'x', ...summary } });
    };
    await answered(60, { detectedIntent: 'URGENT', callbackRequested: true });
    await answered(30, { detectedIntent: 'INFORMATION', callbackRequested: false }, { startedAt: new Date(Date.now() - 3 * DAY) });
    await answered(1);
    await answered(60, undefined, { workspaceId: otherWs });
    await answered(60, undefined, { direction: 'OUTBOUND' });
    expect(await dashboard()).toMatchObject({ callsAnswered: 2, callsToday: 1, urgentCalls: 1, callbacksRequested: 1 });
  });

  it('counts leads, qualified leads, meetings and conversion', async () => {
    await lead();
    await lead({ status: 'Qualified' });
    await lead({ status: 'Negotiation' });
    const booked = await lead();
    const meeting = {
      organizationId: org,
      workspaceId: ws,
      title: 'Demo',
      startTime: new Date(Date.now() + DAY),
      endTime: new Date(Date.now() + DAY + 1800_000),
    };
    // Two meetings with one lead are still one converted lead
    await prisma.meeting.createMany({
      data: [
        { ...meeting, leadId: booked.id },
        { ...meeting, leadId: booked.id, status: 'CONFIRMED' },
        { ...meeting, status: 'CANCELLED' },
      ],
    });
    // Gone: deleted and merged leads
    await lead({ status: 'Won', deletedAt: new Date() });
    await lead({ status: 'Won', mergedIntoId: booked.id });

    const d = await dashboard();
    expect(d).toMatchObject({
      totalLeads: 4,
      newLeadsToday: 4,
      qualifiedLeads: 3,
      meetingsBooked: 2,
      conversionRate: 50,
    });
    expect(d.dailyActivity.at(-1)).toMatchObject({ leads: 4, meetings: 2 });
  });

  it('ignores spam and deleted mail, and replies that never went out', async () => {
    const old = await thread({ unreadCount: 2, lastMessageAt: new Date(Date.now() - DAY) });
    const recent = await thread({ unreadCount: 1, folder: 'PROMOTIONS' });
    const empty = await thread({ lastMessageAt: null });
    await thread({ unreadCount: 5, folder: 'SPAM' });
    await thread({ unreadCount: 5, folder: 'TRASH' });
    await aiReply(old.id);
    await aiReply(old.id, { deliveryStatus: 'FAILED' });
    await aiReply(old.id, { deliveryStatus: 'DRAFT' });
    await aiReply(old.id, { sentAt: new Date(Date.now() - 40 * DAY) });

    const d = await dashboard();
    expect(d.totalConversations).toBe(3);
    expect(d.unreadConversations).toBe(1);
    expect(d.aiRepliesSent).toBe(2);
    expect(d.dailyActivity.reduce((s: number, x: { aiReplies: number }) => s + x.aiReplies, 0)).toBe(1);
    // Newest first; a thread without messages goes last, not first
    expect(d.recentConversations.map((c: { id: string }) => c.id)).toEqual([recent.id, old.id, empty.id]);

    const inbox = await call(request(app).get('/api/v1/conversations/folders'));
    expect(inbox.body.data.counts.inbox).toBe(d.unreadConversations);
  });

  it('puts activity on the right day for the user’s time zone', async () => {
    const created = new Date(Date.now() - 3 * DAY);
    created.setUTCHours(20, 0, 0, 0); // already the next day in India
    await lead({ createdAt: created });
    const on = (d: { dailyActivity: Array<{ date: string; leads: number }> }, date: Date) =>
      d.dailyActivity.find((x) => x.date === date.toISOString().slice(0, 10))?.leads;
    expect(on(await dashboard('?tz=UTC'), created)).toBe(1);
    const india = await dashboard('?tz=Asia/Kolkata');
    expect(on(india, created)).toBe(0);
    expect(on(india, new Date(created.getTime() + DAY))).toBe(1);
    expect((await dashboard('?tz=Nowhere/Bad&days=7.5')).dailyActivity).toHaveLength(7);
    expect((await dashboard('?days=-3')).dailyActivity).toHaveLength(14);
  });

  it('keeps workspaces apart, and adds them up in the all-workspaces view', async () => {
    const c = await contact(otherWs);
    await prisma.lead.create({ data: { organizationId: org, workspaceId: otherWs, contactId: c.id } });
    await prisma.aIAgent.create({
      data: { organizationId: org, workspaceId: otherWs, name: 'Other', status: 'ACTIVE' },
    });
    const [mine, other, all] = [await dashboard(), await dashboard('', otherWs), await dashboard('', null)];
    expect(other.totalLeads).toBe(1);
    expect(all.totalLeads).toBe(mine.totalLeads + 1);
    expect([mine.activeAgents, all.activeAgents]).toEqual([0, 1]);
    const agents = (w: string | null) =>
      call(request(app).get('/api/v1/ai/agents'), w).then((r) => r.body.data.length);
    expect([await agents(ws), await agents(null)]).toEqual([0, 1]);
  });

  it('clears "awaiting approval" once the last reply is reviewed', async () => {
    const t = await thread({ status: 'AWAITING_APPROVAL' });
    const approval = { organizationId: org, workspaceId: ws, conversationId: t.id, proposedReply: 'x' };
    const a = await prisma.approvalRequest.create({ data: approval });
    const b = await prisma.approvalRequest.create({ data: approval });
    const status = async () =>
      (await prisma.conversation.findUniqueOrThrow({ where: { id: t.id } })).status;
    expect((await dashboard()).repliesAwaitingApproval).toBe(2);
    await call(request(app).post(`/api/v1/ai/approvals/${a.id}/reject`)).send({});
    expect(await status()).toBe('AWAITING_APPROVAL');
    await call(request(app).post(`/api/v1/ai/approvals/${b.id}/reject`)).send({});
    expect(await status()).toBe('OPEN');
    expect((await dashboard()).repliesAwaitingApproval).toBe(0);
  });
});
