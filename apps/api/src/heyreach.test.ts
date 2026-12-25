import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAIProviderTransport } from '@neqtra/ai-engine';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';
import { mustAskFirst } from './modules/ai/reply.service.js';
import { autoReplyToAll } from './modules/inbox/auto-reply.js';
import { syncMailbox } from './modules/inbox/sync.js';
import { useMockedFetch } from './test-fetch.js';
import { allowOutbound } from './test-support/allow-outbound.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
useMockedFetch();

type Msg = { sender: 'ME' | 'CORRESPONDENT'; body: string | null; createdAt: string };
interface Chat { id: string; account: number; name: string; messages: Msg[]; over?: object }

/** A small HeyReach: the inbox list carries only the newest message of each conversation. */
const hr = {
  chats: [] as Chat[],
  sent: [] as Array<Record<string, unknown>>,
  sendStatus: 200,
  listStatus: 200,
  view(c: Chat, messages: Msg[]) {
    const last = c.messages.at(-1)!;
    return {
      id: c.id, read: false, groupChat: false, blockedByMe: false, blockedByParticipant: false,
      lastMessageAt: last.createdAt, lastMessageSender: last.sender, totalMessages: c.messages.length,
      linkedInAccountId: c.account, messages,
      correspondentProfile: { profileUrl: `https://www.linkedin.com/in/${c.name}-${runId}`, firstName: c.name, lastName: 'Rao', companyName: 'Acme', position: 'CEO' },
      ...c.over,
    };
  },
};
const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();
const chat = (name: string, messages: Msg[], over?: object) => {
  const c = { id: `2-${name}==`, account: 77, name, messages, over };
  hr.chats.push(c);
  return c;
};

describe('LinkedIn replies through HeyReach', () => {
  let token = '', org = '', ws = '', userId = '', account = '', agentId = '';
  const as = (r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', org).set('X-Workspace-Id', ws);
  const thread = (name: string) =>
    prisma.conversation.findFirst({
      where: { workspaceId: ws, externalThreadId: `77:2-${name}==` },
      include: { messages: { orderBy: { sentAt: 'asc' } }, contact: true, approvals: true },
    });

  beforeAll(async () => {
    setAITransportForTests(new MockAIProviderTransport());
    process.env.OPENAI_API_KEY = 'test-key';
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `hr-${runId}@neqtra-test.com`, password: 'StrongPassword123!', fullName: 'HR Owner', organizationName: `HR ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
    allowOutbound(org);
    account = (
      await prisma.integration.create({
        data: {
          organizationId: org, workspaceId: ws, provider: 'HEYREACH', displayName: 'HeyReach', status: 'CONNECTED',
          credentials: { create: { organizationId: org, encryptedPayload: encryptSecret(JSON.stringify({ apiKey: 'hr_key' }), env.ENCRYPTION_KEY) } },
        } as never,
      })
    ).id;
  });
  beforeEach(() => {
    hr.sent = [];
    hr.sendStatus = hr.listStatus = 200;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://api.heyreach.io');
      expect(new Headers(init?.headers).get('x-api-key')).toBe('hr_key');
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.pathname.endsWith('/GetConversationsV3')) {
        if (hr.listStatus !== 200) return Response.json({ title: 'no' }, { status: hr.listStatus });
        // Two per page, so that paging is used
        const all = hr.chats.filter((c) => c.messages.at(-1)!.createdAt >= body.from);
        const start = Number(body.cursor ?? 0);
        return Response.json({
          items: all.slice(start, start + 2).map((c) => hr.view(c, c.messages.slice(-1))),
          totalCount: all.length, nextCursor: String(start + 2), hasNextPage: start + 2 < all.length,
        });
      }
      if (url.pathname.includes('/GetChatroom/77/')) {
        const c = hr.chats.find((x) => x.id === decodeURIComponent(url.pathname.split('/').at(-1)!))!;
        return Response.json(hr.view(c, c.messages));
      }
      expect(url.pathname).toBe('/api/public/inbox/SendMessage');
      if (hr.sendStatus !== 200) return Response.json({ errorMessage: 'Profile is paused' }, { status: hr.sendStatus });
      hr.sent.push(body);
      return new Response('', { status: 200 });
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('imports conversations with a reply, whole and once', async () => {
    chat('asha', [
      { sender: 'CORRESPONDENT', body: 'Hello', createdAt: ago(95_000) },
      { sender: 'ME', body: 'Hi Asha', createdAt: ago(90_000) },
      { sender: 'CORRESPONDENT', body: 'What does it cost?', createdAt: ago(80_000) },
    ]);
    chat('quiet', [{ sender: 'ME', body: 'Hi', createdAt: ago(500) }]);
    chat('group', [{ sender: 'CORRESPONDENT', body: 'Hi all', createdAt: ago(400) }], { groupChat: true });
    chat('ravi', [{ sender: 'CORRESPONDENT', body: null, createdAt: ago(300) }]);
    const first = await syncMailbox(account);
    expect(first.syncedCount).toBe(4);
    // Asha wrote before the account was connected: imported, but never answered by itself
    expect(first.inbound).toHaveLength(1);
    expect(first.inbound[0].isAutomated).toBe(true);
    const asha = (await thread('asha'))!;
    expect(asha).toMatchObject({ channel: 'linkedin', subject: null, unreadCount: 1, status: 'WAITING_FOR_TEAM', contact: { firstName: 'asha', company: 'Acme', email: null } });
    expect(asha.messages.map((m) => [m.direction, m.bodyText])).toEqual([['INBOUND', 'Hello'], ['OUTBOUND', 'Hi Asha'], ['INBOUND', 'What does it cost?']]);
    expect(await thread('quiet')).toBeNull();
    expect(await thread('group')).toBeNull();
    expect((await syncMailbox(account)).syncedCount).toBe(0);
  });

  it('puts two conversations with one person under one contact', async () => {
    await prisma.contact.create({
      data: { organizationId: org, workspaceId: ws, firstName: 'Meera', linkedinUrl: `linkedin.com/in/MEERA-${runId}/?x=1` },
    });
    chat('meera', [{ sender: 'CORRESPONDENT', body: 'Hello', createdAt: ago(200) }]);
    await syncMailbox(account);
    expect((await thread('meera'))!.contact.firstName).toBe('Meera');
  });

  it('answers from the same profile, and recognises its own message', async () => {
    const asha = (await thread('asha'))!;
    const res = await as(request(app).post(`/api/v1/conversations/${asha.id}/messages`)).send({ bodyText: 'It is 500 a month.' });
    expect(res.status).toBe(201);
    expect(hr.sent).toEqual([{ message: 'It is 500 a month.', subject: '', conversationId: '2-asha==', linkedInAccountId: 77 }]);
    hr.chats[0].messages.push({ sender: 'ME', body: 'It is 500 a month.', createdAt: ago(12) });
    await syncMailbox(account);
    expect((await thread('asha'))!.messages).toHaveLength(4);
  });

  it('keeps the account connected when only one profile is refused', async () => {
    hr.sendStatus = 403;
    const asha = (await thread('asha'))!;
    const res = await as(request(app).post(`/api/v1/conversations/${asha.id}/messages`)).send({ bodyText: 'Again' });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toContain('Profile is paused');
    expect((await prisma.integration.findUniqueOrThrow({ where: { id: account } })).status).toBe('CONNECTED');
  });

  it('answers by itself, but asks first for the chosen types', async () => {
    const agent = await as(request(app).post('/api/v1/ai/agents')).send({
      name: 'Linked', type: 'SALES_REPLY', executionMode: 'AUTONOMOUS', connectedChannels: ['linkedin'],
      systemInstructions: 'Answer politely and briefly.', allowlistedTools: [],
    });
    expect(agent.status).toBe(201);
    agentId = agent.body.data.id;
    await prisma.aIAgent.update({ where: { id: agentId }, data: { status: 'ACTIVE' } });
    const on = await as(request(app).put('/api/v1/conversations/auto-reply')).send({ mode: 'SEND' });
    expect(on.body.data).toMatchObject({ mode: 'SEND', mailbox: 'HeyReach', agent: 'Linked' });
    await prisma.workspace.update({ where: { id: ws }, data: { autoReplySince: new Date(Date.now() - 60_000) } });

    const nina = chat('nina', [{ sender: 'CORRESPONDENT', body: 'Can you share pricing for 20 seats?', createdAt: ago(5) }]);
    await autoReplyToAll((await syncMailbox(account)).inbound);
    expect(hr.sent).toMatchObject([{ conversationId: nina.id }]);
    const intent = (await thread('nina'))!.intent!;

    const patched = await as(request(app).patch(`/api/v1/ai/agents/${agentId}`)).send({ approvalSettings: { askFor: [intent] } });
    expect(patched.status).toBe(200);
    chat('omar', [{ sender: 'CORRESPONDENT', body: 'Can you share pricing for 20 seats?', createdAt: ago(4) }]);
    await autoReplyToAll((await syncMailbox(account)).inbound);
    expect(hr.sent).toHaveLength(1);
    const omar = (await thread('omar'))!;
    expect(omar).toMatchObject({ status: 'AWAITING_APPROVAL', approvals: [{ status: 'PENDING' }] });

    const ok = await as(request(app).post(`/api/v1/ai/approvals/${omar.approvals[0].id}/approve`)).send({});
    expect(ok.status).toBe(200);
    expect(hr.sent.at(-1)).toMatchObject({ conversationId: '2-omar==' });
  });

  it('always asks when unclear or when the setting is damaged', () => {
    const agent = (askFor: unknown) => ({ configuration: { approvalSettings: { askFor } as never } });
    expect(mustAskFirst(agent([]), 'INTERESTED')).toBe(false);
    expect(mustAskFirst(agent([]), 'UNKNOWN')).toBe(true);
    expect(mustAskFirst(agent('INTERESTED'), 'MEETING_REQUEST')).toBe(true);
  });

  it('saves an email address only when it was asked for', async () => {
    const ravi = hr.chats.find((c) => c.name === 'ravi')!;
    ravi.messages.push({ sender: 'CORRESPONDENT', body: `Write to boss@acme-${runId}.com`, createdAt: ago(3) });
    await syncMailbox(account);
    expect((await thread('ravi'))!.contact.email).toBeNull();
    ravi.messages.push({ sender: 'ME', body: 'What is the best email for the invitation?', createdAt: ago(2.5) });
    ravi.messages.push({ sender: 'CORRESPONDENT', body: `Sure, Ravi@acme-${runId}.com.`, createdAt: ago(2) });
    // Our own messages are left for the next round while they are very new
    vi.useFakeTimers({ now: Date.now() + 15_000, toFake: ['Date'] });
    await syncMailbox(account).finally(() => vi.useRealTimers());
    expect((await thread('ravi'))!.contact.email).toBe(`ravi@acme-${runId}.com`);
  });

  it('stops and tells the team when the key is refused', async () => {
    hr.listStatus = 401;
    await expect(syncMailbox(account)).rejects.toThrow(/401/);
    expect((await prisma.integration.findUniqueOrThrow({ where: { id: account } })).status).toBe('ERROR');
    expect(await prisma.notification.count({ where: { organizationId: org, title: { contains: 'connected again' } } })).toBe(1);
  });
});
