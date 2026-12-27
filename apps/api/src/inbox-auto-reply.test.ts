import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import { AIProviderError, MockAIProviderTransport } from '@neqtra/ai-engine';
import { prisma } from '@neqtra/database';
import { buildGmailRawMime, type NormalizedEmailMessage } from '@neqtra/integrations';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';
import { autoReplyTo, autoReplyToAll } from './modules/inbox/auto-reply.js';
import { ingestEmail } from './modules/inbox/ingest.js';
import { pollMailboxes } from './modules/inbox/sync.js';
import { resolveNotifications } from './modules/notifications/notify.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const OWN = `me-${runId}@neqtra-test.com`;

useMockedFetch();

describe('Auto-reply and deleting', () => {
  let token = '';
  let org = '';
  let ws = '';
  let userId = '';
  let agentId = '';
  let integration: Parameters<typeof ingestEmail>[0];
  let n = 0;
  let gmailSends: Array<{ raw: string; threadId?: string }> = [];
  let gmailFails = false;

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);
  const setMode = (mode: string) =>
    as(request(app).put('/api/v1/conversations/auto-reply')).send({ mode });
  const mail = async (over: Partial<NormalizedEmailMessage> = {}) => {
    n += 1;
    const ingested = await ingestEmail(integration, {
      externalMessageId: `m${n}-${runId}`,
      externalThreadId: `t${n}-${runId}`,
      rfcMessageId: `<rfc${n}@x>`,
      fromEmail: `buyer${n}@example.org`,
      toEmail: OWN,
      subject: `Question ${n}`,
      bodyText: 'Can you share pricing for 20 seats?',
      receivedAt: new Date(Date.now() + n).toISOString(),
      providerFolder: 'other',
      isUnread: true,
      ...over,
    });
    return ingested!;
  };
  const decoded = () =>
    gmailSends.map((s) => Buffer.from(s.raw, 'base64url').toString('utf8'));

  beforeAll(async () => {
    setAITransportForTests(new MockAIProviderTransport());
    process.env.OPENAI_API_KEY = 'test-key';
    vi.stubEnv('GOOGLE_CLIENT_ID', 'id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: OWN,
      password: 'StrongPassword123!',
      fullName: 'Auto Owner',
      organizationName: `Auto ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    allowOutbound(org);
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
  });

  beforeEach(() => {
    gmailSends = [];
    gmailFails = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(String(url)).toContain('/messages/send');
      if (gmailFails) return new Response('down', { status: 400 });
      gmailSends.push(JSON.parse(String(init?.body)));
      return Response.json({ id: `sent${gmailSends.length}-${n}-${runId}`, threadId: 'x' });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllEnvs();
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('is off by default and says what is missing', async () => {
    const status = await as(request(app).get('/api/v1/conversations/auto-reply'));
    expect(status.body.data).toMatchObject({ mode: 'OFF', mailbox: null, agent: null });
    const res = await setMode('SEND');
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/mailbox.*agent/);
  });

  it('can draft without an active agent, but not send', async () => {
    integration = await prisma.integration.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        provider: 'GMAIL',
        displayName: OWN,
        status: 'CONNECTED',
        accounts: {
          create: { organizationId: org, workspaceId: ws, externalAccountId: OWN, accountEmail: OWN },
        },
        oauthTokens: {
          create: {
            organizationId: org,
            encryptedAccessToken: encryptSecret('token', env.ENCRYPTION_KEY),
          },
        },
      },
    });
    const before = await mail();
    expect(await autoReplyTo(before)).toBe('skipped');
    expect((await setMode('SEND')).status).toBe(422);
    expect((await setMode('DRAFT')).status).toBe(200);

    const email = await mail();
    expect(await autoReplyTo(email)).toBe('needs_approval');
    const note = await prisma.notification.findFirstOrThrow({ where: { organizationId: org } });
    expect(note).toMatchObject({ type: 'APPROVAL', linkUrl: '/app/agents?tab=approvals' });
    expect(note.title).toMatch(/^Approve reply to .+\?$/);
    // Already waiting for approval, so no second draft
    expect(await autoReplyTo(email)).toBe('skipped');
    expect(gmailSends).toHaveLength(0);
  });

  it('sends a threaded reply once, marked as automatic', async () => {
    const agent = await prisma.aIAgent.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        name: 'Ava',
        status: 'ACTIVE',
        executionMode: 'AUTONOMOUS',
        policies: { create: { organizationId: org, workspaceId: ws } },
      },
    });
    agentId = agent.id;
    // The agent's own setting has the last word
    const setAgentMode = (executionMode: 'APPROVAL_REQUIRED' | 'AUTONOMOUS') =>
      prisma.aIAgent.update({ where: { id: agentId }, data: { executionMode } });
    await setAgentMode('APPROVAL_REQUIRED');
    expect((await setMode('SEND')).body.error.message).toMatch(/Send automatically/);
    await setAgentMode('AUTONOMOUS');
    // Nor can it send through a Gmail that only allowed reading
    const setScope = (scope: string | null) =>
      prisma.oAuthToken.updateMany({ where: { integrationId: integration.id }, data: { scope } });
    const maySend = async () =>
      (await as(request(app).get('/api/v1/conversations/mailboxes'))).body.data[0].maySend;
    await setScope('openid https://www.googleapis.com/auth/gmail.readonly');
    expect((await setMode('SEND')).body.error.message).toContain(`permission to send from ${OWN}`);
    expect(await maySend()).toBe(false);
    await setScope('openid https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send');
    expect(await maySend()).toBe(true);
    expect((await setMode('SEND')).status).toBe(200);
    await setAgentMode('APPROVAL_REQUIRED');
    expect(await autoReplyTo(await mail())).toBe('needs_approval');
    expect(gmailSends).toHaveLength(0);
    await setAgentMode('AUTONOMOUS');

    const email = await mail();
    expect(await autoReplyTo(email)).toBe('sent');
    expect(await autoReplyTo(email)).toBe('skipped');
    expect(gmailSends).toHaveLength(1);
    expect(gmailSends[0].threadId).toBe(`t${n}-${runId}`);
    expect(decoded()[0]).toContain(`To: buyer${n}@example.org`);
    expect(decoded()[0]).toContain(`Subject: Re: Question ${n}`);
    expect(decoded()[0]).toContain(`In-Reply-To: <rfc${n}@x>`);
    expect(decoded()[0]).toContain('Auto-Submitted: auto-replied');
    const conv = await prisma.conversation.findUniqueOrThrow({
      where: { id: email.conversationId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    expect(conv.status).toBe('WAITING_FOR_CUSTOMER');
    expect(conv.messages[1]).toMatchObject({ senderType: 'AI_AGENT', deliveryStatus: 'SENT' });
  });

  it.each<[string, () => Partial<NormalizedEmailMessage>]>([
    ['email from before it was switched on', () => ({ receivedAt: '2020-01-01T00:00:00.000Z' })],
    ['newsletters', () => ({ isBulk: true })],
    ['other auto-responders', () => ({ isAutomated: true })],
    ['no-reply addresses', () => ({ fromEmail: 'no-reply@shop.com' })],
    ['bounces', () => ({ fromEmail: 'mailer-daemon@googlemail.com' })],
    ['its own mailbox', () => ({ fromEmail: OWN })],
    ['spam', () => ({ providerFolder: 'spam' })],
    ['people who unsubscribe', () => ({ bodyText: 'Please unsubscribe me' })],
    ['people who are not interested', () => ({ bodyText: 'We are not interested, thanks' })],
  ])('never answers %s', async (_name, over) => {
    expect(await autoReplyTo(await mail(over()))).toBe('skipped');
    expect(gmailSends).toHaveLength(0);
  });

  it('does not answer once a person has replied', async () => {
    const email = await mail();
    const waiting = await prisma.approvalRequest.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        conversationId: email.conversationId,
        proposedReply: 'AI draft',
      },
    });
    const res = await as(
      request(app).post(`/api/v1/conversations/${email.conversationId}/messages`)
    ).send({ bodyText: 'I will handle this' });
    expect(res.status).toBe(201);
    // The waiting draft is dropped, so it can't go out as a second answer
    expect(
      (await prisma.approvalRequest.findUniqueOrThrow({ where: { id: waiting.id } })).status
    ).toBe('EXPIRED');
    expect(await autoReplyTo(email)).toBe('skipped');
    expect(decoded()[0]).not.toContain('Auto-Submitted');
    expect(gmailSends).toHaveLength(1);
  });

  it('does not send if switched off while the reply is being written', async () => {
    const email = await mail();
    const mock = new MockAIProviderTransport();
    setAITransportForTests({
      testConnection: () => mock.testConnection(),
      complete: async (req) => {
        if (!req.jsonMode) await setMode('OFF');
        return mock.complete(req);
      },
    });
    expect(await autoReplyTo(email)).toBe('skipped');
    setAITransportForTests(mock);
    expect(gmailSends).toHaveLength(0);
    await setMode('SEND');
  });

  it('asks a person about complaints, and when the daily limit is reached', async () => {
    const complaint = await mail({ bodyText: 'This is a scam, I will call my lawyer' });
    expect(await autoReplyTo(complaint)).toBe('needs_approval');
    await prisma.aIExecutionPolicy.updateMany({ where: { agentId }, data: { maxAutonomousPerDay: 0 } });
    expect(await autoReplyTo(await mail())).toBe('needs_approval');
    await prisma.aIExecutionPolicy.updateMany({ where: { agentId }, data: { maxAutonomousPerDay: 50 } });
    expect(gmailSends).toHaveLength(0);
  });

  it('asks a person when the email has a word chosen in Settings', async () => {
    const keywords = (words: string) =>
      as(request(app).patch(`/api/v1/workspaces/${ws}`)).send({
        companyProfile: { escalationRules: { keywords: words } },
      });
    expect((await keywords('refund, 20 SEATS')).status).toBe(200);
    expect(await autoReplyTo(await mail())).toBe('needs_approval');
    expect(gmailSends).toHaveLength(0);
    expect(await autoReplyTo(await mail({ bodyText: 'Can you share pricing?' }))).toBe('sent');
    await keywords('');
    expect(await autoReplyTo(await mail())).toBe('sent');
  });

  it('sends a typed reply once, even when Send is pressed twice', async () => {
    const { conversationId } = await mail();
    const send = () =>
      as(request(app).post(`/api/v1/conversations/${conversationId}/messages`)).send({
        bodyText: 'Hello',
        direction: 'OUTBOUND',
        idempotencyKey: `twice-${runId}`,
      });
    expect((await send()).body.data.deliveryStatus).toBe('SENT');
    expect((await send()).body.data.deliveryStatus).toBe('SENT');
    expect(gmailSends).toHaveLength(1);
  });

  it('leaves a thread alone while a draft waits for a person', async () => {
    const setAgentMode = (executionMode: 'APPROVAL_REQUIRED' | 'AUTONOMOUS') =>
      prisma.aIAgent.update({ where: { id: agentId }, data: { executionMode } });
    await setAgentMode('APPROVAL_REQUIRED');
    const thread = { externalThreadId: `twice-${runId}`, fromEmail: 'twice@example.org' };
    const first = await mail(thread);
    expect(await autoReplyTo(first)).toBe('needs_approval');
    const later = new Date(Date.now() + 1000).toISOString();
    expect(await autoReplyTo(await mail({ ...thread, receivedAt: later }))).toBe('skipped');
    expect(
      await prisma.approvalRequest.count({
        where: { conversationId: first.conversationId, status: 'PENDING' },
      })
    ).toBe(1);
    await setAgentMode('AUTONOMOUS');
  });

  it('stops after three replies in one thread per day', async () => {
    const thread = { externalThreadId: `loop-${runId}`, fromEmail: 'loop@example.org' };
    const outcomes = [];
    for (let i = 0; i < 4; i += 1) {
      outcomes.push(
        await autoReplyTo(
          await mail({ ...thread, receivedAt: new Date(Date.now() + 1000).toISOString() })
        )
      );
      await prisma.message.updateMany({
        where: { conversation: { externalThreadId: thread.externalThreadId } },
        data: { sentAt: new Date(Date.now() - 1000) },
      });
    }
    expect(outcomes).toEqual(['sent', 'sent', 'sent', 'skipped']);
  });

  it('records a failed send honestly, automatic or manual', async () => {
    gmailFails = true;
    const email = await mail();
    expect(await autoReplyTo(email)).toBe('failed');
    const manual = await as(
      request(app).post(`/api/v1/conversations/${email.conversationId}/messages`)
    ).send({ bodyText: 'Hello' });
    expect(manual.status).toBe(502);
    const list = await as(request(app).get('/api/v1/conversations?folder=failed_sends'));
    expect(list.body.data.map((c: { id: string }) => c.id)).toEqual([email.conversationId]);
    expect(list.body.data[0].status).toBe('OPEN');
    const told = await prisma.notification.findMany({ where: { userId, type: 'PROBLEM' } });
    expect(told).toMatchObject([
      { linkUrl: `/app/inbox?conversation=${email.conversationId}`, workspaceId: ws },
    ]);
  });

  it('says once a day that emails stay unanswered, and why', async () => {
    const broken = new MockAIProviderTransport();
    vi.spyOn(broken, 'complete').mockRejectedValue(new AIProviderError('OPENAI', 401, 'bad key'));
    setAITransportForTests(broken);
    await autoReplyToAll([await mail(), await mail()]);
    await autoReplyToAll([await mail()]);
    setAITransportForTests(new MockAIProviderTransport());
    const told = await prisma.notification.findMany({
      where: { userId, title: 'Auto-reply could not answer a message' },
    });
    expect(told).toHaveLength(1);
    expect(told[0].body).toContain('rejected the API key');
  });

  it('checks the mailbox by itself, renewing an expired sign-in', async () => {
    await prisma.oAuthToken.updateMany({
      where: { integrationId: integration.id },
      data: {
        expiresAt: new Date(0),
        encryptedRefreshToken: encryptSecret('refresh', env.ENCRYPTION_KEY),
      },
    });
    const seen: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'fresh', expires_in: 3600 });
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fresh');
      if (u.includes('/messages/send')) {
        seen.push('send');
        return Response.json({ id: `polled-reply-${runId}`, threadId: 'p' });
      }
      if (u.endsWith('/profile')) return Response.json({});
      if (u.includes('/messages?')) return Response.json({ messages: [{ id: `p1-${runId}`, threadId: `p-${runId}` }] });
      seen.push('get');
      return Response.json({
        id: `p1-${runId}`,
        threadId: `p-${runId}`,
        labelIds: ['INBOX', 'UNREAD'],
        internalDate: String(Date.now() + 5000),
        snippet: 'What does it cost?',
        payload: { headers: [{ name: 'From', value: 'P <poll@example.org>' }, { name: 'Subject', value: 'Polled' }] },
      });
    });
    await pollMailboxes();
    await pollMailboxes();
    expect(seen).toEqual(['get', 'send']);
  });

  it('still brings in new mail with auto-reply off, without answering it', async () => {
    const before = await prisma.workspace.findUniqueOrThrow({ where: { id: ws } });
    await prisma.workspace.update({ where: { id: ws }, data: { autoReplyMode: 'OFF' } });
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      urls.push(String(url));
      if (String(url).endsWith('/profile')) return Response.json({});
      if (String(url).includes('/messages?')) {
        return Response.json({ messages: [{ id: `off-${runId}`, threadId: `off-${runId}` }] });
      }
      return Response.json({
        id: `off-${runId}`,
        threadId: `off-${runId}`,
        labelIds: ['INBOX', 'UNREAD'],
        internalDate: String(Date.now() + 5000),
        snippet: 'Are you open today?',
        payload: { headers: [{ name: 'From', value: 'O <off@example.org>' }] },
      });
    });
    await pollMailboxes();
    const thread = await prisma.conversation.findFirstOrThrow({
      where: { workspaceId: ws, externalThreadId: `off-${runId}` },
      include: { messages: true, approvals: true },
    });
    expect(thread.messages).toHaveLength(1);
    expect(thread.approvals).toHaveLength(0);
    expect(urls.some((u) => u.includes('/send'))).toBe(false);
    await prisma.workspace.update({
      where: { id: ws },
      data: { autoReplyMode: before.autoReplyMode },
    });
  });

  it('speaks up when a mailbox stays unreachable, and clears that once it works', async () => {
    const open = () =>
      prisma.notification.findMany({ where: { dedupeKey: `mailbox_${integration.id}` } });
    const down = vi.spyOn(globalThis, 'fetch');
    down.mockImplementation(async () => new Response('', { status: 400 }));
    for (let i = 0; i < 9; i += 1) await pollMailboxes();
    expect(await open()).toHaveLength(0);
    for (let i = 0; i < 3; i += 1) await pollMailboxes();
    expect(await open()).toMatchObject([{ userId, type: 'PROBLEM', readAt: null }]);
    down.mockImplementation(async () => Response.json({}));
    await pollMailboxes();
    expect(await open()).toHaveLength(0);
  });

  it('asks to reconnect when the sign-in was revoked', async () => {
    await prisma.oAuthToken.updateMany({ where: { integrationId: integration.id }, data: { expiresAt: new Date(0) } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 400 }));
    await pollMailboxes();
    expect((await prisma.integration.findUniqueOrThrow({ where: { id: integration.id } })).status).toBe('REQUIRES_REAUTH');
    const key = `connection_${integration.id}`;
    const told = await prisma.notification.findMany({ where: { dedupeKey: key } });
    expect(told).toMatchObject([{ userId, type: 'PROBLEM', readAt: null }]);
    await resolveNotifications(key);
    expect(await prisma.notification.findUnique({ where: { id: told[0].id } })).toMatchObject({
      dedupeKey: null,
      readAt: expect.any(Date),
    });
    await prisma.integration.update({ where: { id: integration.id }, data: { status: 'CONNECTED' } });
    await prisma.oAuthToken.updateMany({ where: { integrationId: integration.id }, data: { expiresAt: null } });
  });

  it('deletes to Trash, restores, and only deletes forever from Trash or Spam', async () => {
    const a = await mail({ subject: 'Delete A' });
    const b = await mail({ subject: 'Delete B' });
    const post = (path: string, body: object) =>
      as(request(app).post(`/api/v1/conversations/${path}`)).send(body);
    const ids = [a.conversationId, b.conversationId];

    expect((await post('delete-forever', { ids })).body.data.count).toBe(0);
    expect((await post('bulk', { ids, action: 'trash' })).body.data.count).toBe(2);
    expect((await post('bulk', { ids: [ids[1]], action: 'restore' })).body.data.count).toBe(1);
    expect((await post('delete-forever', { all: 'TRASH' })).body.data.count).toBe(1);
    expect(await prisma.conversation.count({ where: { id: { in: ids } } })).toBe(1);
    expect((await post('delete-forever', { all: 'INBOX' })).status).toBe(400);

    // Deleted mail must not come back with the next sync
    const again = await ingestEmail(integration, {
      externalMessageId: (await prisma.externalRecordMapping.findFirstOrThrow({ where: { internalId: a.messageId } })).externalId,
      externalThreadId: 'whatever',
      fromEmail: 'x@y.com',
      toEmail: OWN,
      subject: 'Delete A',
      bodyText: 'x',
      receivedAt: new Date().toISOString(),
    });
    expect(again).toBeNull();

    await prisma.organizationMember.updateMany({ where: { userId }, data: { role: 'SALES_REP' } });
    expect((await post('bulk', { ids: [ids[1]], action: 'trash' })).status).toBe(200);
    expect((await post('delete-forever', { all: 'TRASH' })).status).toBe(403);
    expect((await setMode('OFF')).status).toBe(403);
  });

  it('cannot be tricked into adding email headers through the subject', () => {
    const raw = buildGmailRawMime({
      accessToken: '',
      to: 'a@b.com',
      subject: 'Hi\r\nBcc: victim@x.com',
      bodyText: 'x',
    });
    expect(Buffer.from(raw, 'base64url').toString()).not.toMatch(/^Bcc:/m);
  });
});
