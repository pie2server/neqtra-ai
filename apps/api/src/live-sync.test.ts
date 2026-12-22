import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { realtimeBus } from './lib/realtime.js';
import { notifyNewEmails } from './modules/notifications/notify.js';
import { syncMailbox } from './modules/inbox/sync.js';

vi.mock('./modules/notifications/notify.js', () => ({
  notifyNewEmails: vi.fn(async () => undefined),
  notifyMembers: vi.fn(async () => 0),
  resolveNotifications: vi.fn(async () => undefined),
}));

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

interface FakeMessage {
  threadId: string;
  labelIds: string[];
  from: string;
  at: number;
}

/** A small Gmail: messages, plus the history feed that reports each change. */
const gmail = {
  messages: new Map<string, FakeMessage>(),
  history: [] as Array<Record<string, unknown>>,
  forgetful: false,
  failNext: '',
  /** Status and body that every change gets, when set. */
  refuse: null as null | [number, string],
  changes: [] as string[],
  calls: [] as string[],
  ref: (id: string) => ({ id, threadId: gmail.messages.get(id)?.threadId }),
  add(id: string, threadId: string, over: Partial<FakeMessage> = {}) {
    gmail.messages.set(`${id}-${runId}`, {
      threadId: `${threadId}-${runId}`,
      labelIds: ['INBOX', 'UNREAD'],
      from: `${threadId}@example.org`,
      at: Date.now() - 60_000,
      ...over,
    });
    gmail.history.push({ messagesAdded: [{ message: gmail.ref(`${id}-${runId}`) }] });
  },
  label(id: string, add: string[], remove: string[]) {
    const msg = gmail.messages.get(`${id}-${runId}`)!;
    msg.labelIds = [...new Set([...msg.labelIds.filter((l) => !remove.includes(l)), ...add])];
    const message = gmail.ref(`${id}-${runId}`);
    if (add.length) gmail.history.push({ labelsAdded: [{ message, labelIds: add }] });
    if (remove.length) gmail.history.push({ labelsRemoved: [{ message, labelIds: remove }] });
  },
  erase(id: string) {
    const message = gmail.ref(`${id}-${runId}`);
    gmail.messages.delete(`${id}-${runId}`);
    gmail.history.push({ messagesDeleted: [{ message }] });
  },
};

useMockedFetch();

describe('Live mailbox sync', () => {
  let token = '';
  let org = '';
  let ws = '';
  let userId = '';
  let mailbox = '';

  const sync = () => syncMailbox(mailbox);
  const thread = (name: string) =>
    prisma.conversation.findFirst({
      where: { workspaceId: ws, externalThreadId: `${name}-${runId}` },
      include: { messages: true, approvals: true },
    });

  beforeAll(async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `live-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: 'Live Owner',
      organizationName: `Live ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
    const base = { organizationId: org, workspaceId: ws };
    mailbox = (
      await prisma.integration.create({
        data: {
          ...base,
          provider: 'GMAIL',
          displayName: 'me@mybiz.com',
          status: 'CONNECTED',
          oauthTokens: {
            create: { organizationId: org, encryptedAccessToken: encryptSecret('t', env.ENCRYPTION_KEY) },
          },
        },
      })
    ).id;
  });

  beforeEach(() => {
    gmail.calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const [kind, id, change] = url.pathname.split('/users/me/')[1].split('/');
      gmail.calls.push(kind);
      if (init?.method === 'POST') {
        if (gmail.refuse) return new Response(gmail.refuse[1], { status: gmail.refuse[0] });
        const body = JSON.parse(String(init.body)) as Record<string, string[]>;
        gmail.changes.push(change);
        const add = change === 'trash' ? ['TRASH'] : (body.addLabelIds ?? []);
        const remove = change === 'untrash' ? ['TRASH'] : (body.removeLabelIds ?? []);
        for (const [key, m] of gmail.messages) {
          if (m.threadId === id) gmail.label(key.replace(`-${runId}`, ''), add, remove);
        }
        return Response.json({});
      }
      if (gmail.failNext && id?.startsWith(gmail.failNext)) {
        gmail.failNext = '';
        return new Response('busy', { status: 503 });
      }
      if (kind === 'profile') return Response.json({ historyId: String(gmail.history.length) });
      if (kind === 'history') {
        if (gmail.forgetful) return new Response('gone', { status: 404 });
        const from = Number(url.searchParams.get('pageToken') ?? url.searchParams.get('startHistoryId'));
        // Two entries per page, to go through paging as well
        return Response.json({
          historyId: String(gmail.history.length),
          history: gmail.history.slice(from, from + 2),
          ...(from + 2 < gmail.history.length ? { nextPageToken: String(from + 2) } : {}),
        });
      }
      if (kind === 'threads') {
        const messages = [...gmail.messages.values()].filter((m) => m.threadId === id);
        if (!messages.length) return new Response('', { status: 404 });
        return Response.json({ messages: messages.map(({ labelIds }) => ({ labelIds })) });
      }
      if (!id) {
        return Response.json({ messages: [...gmail.messages.keys()].map((key) => ({ id: key })) });
      }
      const msg = gmail.messages.get(id);
      if (!msg) return new Response('', { status: 404 });
      return Response.json({
        id,
        threadId: msg.threadId,
        labelIds: msg.labelIds,
        internalDate: String(msg.at),
        snippet: `text of ${id}`,
        payload: {
          headers: [
            { name: 'From', value: msg.from },
            { name: 'To', value: msg.labelIds.includes('SENT') ? 'a@example.org' : 'me@mybiz.com' },
            { name: 'Subject', value: 'Hello' },
          ],
        },
      });
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('imports once, then asks only for changes', async () => {
    gmail.add('m1', 'a');
    expect((await sync()).syncedCount).toBe(1);
    expect(notifyNewEmails).not.toHaveBeenCalled();
    gmail.calls = [];
    expect((await sync()).syncedCount).toBe(0);
    expect(gmail.calls).toEqual(['history']);
  });

  it('brings in new mail and tells open screens', async () => {
    const events: string[] = [];
    const stop = realtimeBus.subscribe(org, ws, (e) => events.push(e.type));
    for (const id of ['m2', 'm3', 'm4']) gmail.add(id, id);
    gmail.add('old', 'old', { at: Date.now() - 3 * 60 * 60_000 });
    expect((await sync()).inbound).toHaveLength(4);
    expect(vi.mocked(notifyNewEmails).mock.calls.at(-1)![0]).toHaveLength(3);
    expect(events).toEqual(['message.created']);
    await sync();
    expect(events).toHaveLength(1);
    stop();
  });

  it('loses nothing when a download fails halfway', async () => {
    gmail.add('m5', 'b');
    gmail.add('m6', 'c');
    gmail.failNext = 'm6';
    await expect(sync()).rejects.toThrow(/503/);
    await sync();
    expect((await thread('b'))?.messages).toHaveLength(1);
    expect((await thread('c'))?.messages).toHaveLength(1);
  });

  it('mirrors read, archive, spam and delete, and back', async () => {
    expect((await thread('a'))?.unreadCount).toBe(1);
    gmail.label('m1', [], ['UNREAD']);
    await sync();
    expect((await thread('a'))?.unreadCount).toBe(0);
    gmail.label('m1', ['UNREAD'], []);
    await sync();
    expect((await thread('a'))?.unreadCount).toBe(1);

    gmail.label('m1', [], ['INBOX']);
    await sync();
    expect((await thread('a'))?.status).toBe('ARCHIVED');
    gmail.label('m1', ['INBOX'], []);
    await sync();
    expect((await thread('a'))?.status).toBe('OPEN');

    for (const label of ['SPAM', 'TRASH']) {
      gmail.label('m1', [label], ['INBOX']);
      await sync();
      expect((await thread('a'))?.folder).toBe(label);
      gmail.label('m1', ['INBOX'], [label]);
      await sync();
      expect((await thread('a'))?.folder).toBe('INBOX');
    }
  });

  it('keeps a copy in Trash when the email is erased in Gmail', async () => {
    gmail.erase('m2');
    await sync();
    expect((await thread('m2'))?.folder).toBe('TRASH');
  });

  it('leaves alone what was deleted here', async () => {
    const c = (await thread('b'))!;
    await prisma.conversation.update({
      where: { id: c.id },
      data: { folder: 'TRASH', folderLocked: true, folderReason: 'Deleted by your team' },
    });
    gmail.label('m5', [], ['UNREAD']);
    gmail.label('m5', ['TRASH'], []);
    gmail.label('m5', [], ['TRASH']);
    await sync();
    expect((await thread('b'))?.folder).toBe('TRASH');
  });

  it('follows a draft written in Gmail until it is sent', async () => {
    gmail.add('d1', 'c', { labelIds: ['DRAFT'] });
    await sync();
    expect((await thread('c'))?.messages).toHaveLength(2);
    gmail.erase('d1');
    await sync();
    const after = await thread('c');
    expect(after?.messages).toHaveLength(1);
    expect(after?.folder).toBe('INBOX');
  });

  it('drops a waiting AI draft when the answer was sent from Gmail', async () => {
    const c = (await thread('c'))!;
    const draft = { organizationId: org, workspaceId: ws, conversationId: c.id, proposedReply: 'x' };
    await prisma.approvalRequest.create({
      data: { ...draft, createdAt: new Date(Date.now() - 120_000) },
    });
    gmail.add('s1', 'c', { labelIds: ['SENT'], from: 'me@mybiz.com' });
    await sync();
    const after = await thread('c');
    expect(after?.approvals.map((a) => a.status)).toEqual(['EXPIRED']);
    expect(after?.status).toBe('WAITING_FOR_CUSTOMER');
  });

  it('waits before importing a reply that may have just been sent from here', async () => {
    gmail.add('s2', 'c', { labelIds: ['SENT'], from: 'me@mybiz.com', at: Date.now() });
    expect((await sync()).syncedCount).toBe(0);
    gmail.messages.get(`s2-${runId}`)!.at = Date.now() - 11_000;
    expect((await sync()).syncedCount).toBe(1);
    expect((await sync()).syncedCount).toBe(0);
  });

  it('starts over when Gmail no longer remembers the last check', async () => {
    gmail.forgetful = true;
    gmail.add('m7', 'late');
    expect((await sync()).syncedCount).toBe(1);
    gmail.forgetful = false;
    expect((await sync()).syncedCount).toBe(0);
  });

  describe('changes made here', () => {
    const as = (req: request.Test) =>
      req
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', org)
        .set('X-Workspace-Id', ws);
    const post = (path: string, body: object) =>
      as(request(app).post(`/api/v1/conversations${path}`)).send(body);
    const patch = (id: string, body: object) =>
      as(request(app).patch(`/api/v1/conversations/${id}`)).send(body);
    const labels = (id: string) => [...gmail.messages.get(`${id}-${runId}`)!.labelIds].sort();
    const queued = () =>
      prisma.integrationSyncJob.count({
        where: { integrationId: mailbox, jobType: 'mailbox_change' },
      });
    const setScope = (scope: string) =>
      prisma.oAuthToken.updateMany({ where: { integrationId: mailbox }, data: { scope } });
    let id = '';

    beforeAll(() => {
      gmail.add('w1', 'w');
      gmail.add('w2', 'w');
    });

    it('stay here when Gmail only allowed reading', async () => {
      await setScope('https://www.googleapis.com/auth/gmail.readonly');
      await sync();
      id = (await thread('w'))!.id;
      await patch(id, { unreadCount: 0 });
      await sync();
      expect(gmail.changes).toEqual([]);
      expect(labels('w1')).toEqual(['INBOX', 'UNREAD']);
      await prisma.conversation.update({ where: { id }, data: { unreadCount: 2 } });
      await setScope('openid https://www.googleapis.com/auth/gmail.modify');
    });

    it('are repeated in Gmail, without bouncing back', async () => {
      await patch(id, { unreadCount: 0 });
      await sync();
      expect(labels('w1')).toEqual(['INBOX']);
      expect(labels('w2')).toEqual(['INBOX']);

      await patch(id, { status: 'ARCHIVED' });
      await sync();
      expect(labels('w1')).toEqual([]);
      await patch(id, { status: 'OPEN' });
      await sync();
      expect(labels('w1')).toEqual(['INBOX']);

      await post('/bulk', { ids: [id], action: 'trash' });
      await sync();
      expect(labels('w1')).toContain('TRASH');
      expect((await thread('w'))?.folderReason).toBe('Deleted by your team');
      await post('/bulk', { ids: [id], action: 'restore' });
      await sync();
      expect(labels('w1')).toEqual(['INBOX']);

      await post(`/${id}/move`, { folder: 'SPAM' });
      await sync();
      expect(labels('w1')).toEqual(['SPAM']);
      await post(`/${id}/move`, { folder: 'INBOX' });
      await sync();
      await sync();
      expect(labels('w1')).toEqual(['INBOX']);
      expect(await thread('w')).toMatchObject({ folder: 'INBOX', status: 'OPEN', unreadCount: 0 });

      gmail.changes = [];
      await post(`/${id}/move`, { folder: 'PROMOTIONS' });
      await sync();
      expect(gmail.changes).toEqual([]);
      expect(await queued()).toBe(0);
    });

    it('wait while Gmail is down, then go out in order', async () => {
      gmail.refuse = [503, 'down'];
      await post('/bulk', { ids: [id], action: 'trash' });
      await post('/bulk', { ids: [id], action: 'restore' });
      await expect(sync()).rejects.toThrow(/503/);
      gmail.refuse = [403, '{"reason":"rateLimitExceeded"}'];
      await expect(sync()).rejects.toThrow(/403/);
      expect(await queued()).toBe(2);
      gmail.refuse = null;
      await sync();
      expect(gmail.changes).toEqual(['trash', 'untrash', 'modify']);
      expect(await queued()).toBe(0);
      expect((await thread('w'))?.folder).toBe('INBOX');
    });

    it('are dropped when Gmail refuses them for good, so syncing goes on', async () => {
      gmail.refuse = [403, 'insufficient permissions'];
      await patch(id, { status: 'ARCHIVED' });
      await sync();
      expect(await queued()).toBe(0);
      gmail.refuse = null;
    });

    it('move to Gmail’s Trash when deleted forever here, and never come back', async () => {
      await post('/bulk', { ids: [id], action: 'trash' });
      expect((await post('/delete-forever', { ids: [id] })).body.data.count).toBe(1);
      await sync();
      expect(labels('w1')).toContain('TRASH');
      await sync();
      expect(await thread('w')).toBeNull();
    });
  });

  it('reports whether the mailbox is live', async () => {
    const state = async () =>
      (
        await request(app)
          .get('/api/v1/conversations/mailboxes')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Organization-Id', org)
          .set('X-Workspace-Id', ws)
      ).body.data[0].state;
    expect(await state()).toBe('live');
    const set = (data: object) => prisma.integration.update({ where: { id: mailbox }, data });
    await set({ lastSyncedAt: new Date(Date.now() - 300_000) });
    expect(await state()).toBe('delayed');
    await set({ status: 'REQUIRES_REAUTH' });
    expect(await state()).toBe('signed_out');
  });
});
