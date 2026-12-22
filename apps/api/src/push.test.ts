import crypto from 'node:crypto';
import request from 'supertest';
import { generateRequestDetails } from 'web-push';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { signAccessToken } from './lib/jwt.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import { notifyMembers, notifyNewEmails } from './modules/notifications/notify.js';
import { isPushService, vapidKeys } from './modules/notifications/push.js';

vi.mock('web-push', async (original) => {
  const actual = await original<typeof import('web-push')>();
  return { ...actual, generateRequestDetails: vi.fn(actual.generateRequestDetails) };
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PUSH = '/api/v1/notifications/push';

const subscription = (name: string, host = 'fcm.googleapis.com') => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://${host}/fcm/send/${name}-${runId}`,
    keys: {
      p256dh: ecdh.getPublicKey('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    },
  };
};

useMockedFetch();

describe('Push notifications', () => {
  const people = [] as Array<{ token: string; id: string; org: string; ws: string }>;
  let status = 201;
  let emails: string[] = [];
  let mailDown = false;
  let sent: Array<{ device: string; title: string; body: string; url: string }> = [];

  const as = (who: number, req: request.Test) =>
    req.set('Authorization', `Bearer ${people[who].token}`).set('X-Organization-Id', people[who].org);
  const save = (who: number, sub: object, types = ['EMAIL', 'APPROVAL', 'MEETING']) =>
    as(who, request(app).put(PUSH)).send({ subscription: sub, label: 'iPhone (app)', types });
  const devices = async (who: number) =>
    (await as(who, request(app).get(PUSH))).body.data.devices as Array<{ id: string }>;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  beforeAll(async () => {
    for (const name of ['owner', 'mate', 'stranger']) {
      const reg = await request(app).post('/api/v1/auth/register').send({
        email: `push-${name}-${runId}@neqtra-test.com`,
        password: 'StrongPassword123!',
        fullName: name,
        organizationName: `${name} ${runId}`,
      });
      const { user, accessToken } = reg.body.data;
      const [org] = user.organizations;
      people.push({ token: accessToken, id: user.id, org: org.id, ws: org.workspaces[0].id });
    }
    allowOutbound(people[0].org);
    await prisma.organizationMember.create({
      data: { organizationId: people[0].org, userId: people[1].id },
    });
  });

  beforeEach(() => {
    status = 201;
    sent = [];
    emails = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('gmail.googleapis.com')) {
        if (mailDown) return new Response('', { status: 400 });
        emails.push(Buffer.from(JSON.parse(String(init!.body)).raw, 'base64url').toString());
        return Response.json({ id: crypto.randomUUID(), threadId: 't' });
      }
      const [, content] = vi
        .mocked(generateRequestDetails)
        .mock.calls.findLast(([sub]) => sub.endpoint === String(url))!;
      const { title, body, url: link } = JSON.parse(String(content));
      // What leaves the server must be unreadable
      expect(Buffer.from(init!.body as Uint8Array).toString('latin1')).not.toContain(title);
      sent.push({ device: String(url).split('/').pop()!.split('-')[0], title, body, url: link });
      return new Response(null, { status });
    });
  });
  afterEach(() => vi.mocked(globalThis.fetch).mockRestore());
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: people.map((p) => p.org) } } });
    await prisma.user.deleteMany({ where: { id: { in: people.map((p) => p.id) } } });
    await prisma.$disconnect();
  });

  it('keeps one stable key and accepts only real push services', async () => {
    const res = await as(0, request(app).get(PUSH));
    expect(res.body.data).toEqual({ publicKey: vapidKeys().publicKey, devices: [] });
    expect(Buffer.from(vapidKeys().publicKey, 'base64url')).toHaveLength(65);
    for (const url of [
      'https://web.push.apple.com/Qabc',
      'https://wns2-sg2p.notify.windows.com/w/?token=x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
    ]) {
      expect(isPushService(url)).toBe(true);
    }
    for (const url of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://fcm.googleapis.com.evil.com/x',
      'https://fcm.googleapis.com@127.0.0.1/x',
      'https://localhost/x',
      'nonsense',
    ]) {
      expect(isPushService(url)).toBe(false);
    }
    expect((await save(0, subscription('x', '169.254.169.254'))).status).toBe(400);
    expect((await request(app).get(PUSH)).status).toBe(401);
  });

  it('keeps devices private to their owner', async () => {
    const sub = subscription('phone');
    const { id } = (await save(0, sub)).body.data;
    expect((await save(0, sub)).body.data.id).toBe(id);
    expect(await devices(0)).toHaveLength(1);
    expect(await devices(1)).toHaveLength(0);
    expect((await as(1, request(app).post(`${PUSH}/${id}/test`))).status).toBe(404);
    expect((await as(1, request(app).delete(`${PUSH}/${id}`))).status).toBe(404);
    expect((await as(0, request(app).post(`${PUSH}/${id}/test`))).status).toBe(200);
    expect(sent).toMatchObject([{ device: 'phone', title: 'Notifications work' }]);

    // Someone else signs in on the same phone
    await save(1, sub);
    expect(await devices(0)).toHaveLength(0);
    expect(await devices(1)).toHaveLength(1);
    await as(1, request(app).delete(`${PUSH}/${id}`));
    expect(await devices(1)).toHaveLength(0);
  });

  it('reaches the right people, for what they chose', async () => {
    await save(0, subscription('owner'));
    await save(1, subscription('mate'), ['MEETING']);
    await save(2, subscription('stranger'));
    const base = {
      organizationId: people[0].org,
      workspaceId: people[0].ws,
      title: 'A booking',
      body: 'B',
      linkUrl: '/app/inbox?conversation=1',
    };
    expect(await notifyMembers({ ...base, type: 'MEETING' })).toBe(2);
    await vi.waitFor(() => expect(sent.map((s) => s.device).sort()).toEqual(['mate', 'owner']));
    const link = new URL(sent[0].url, 'https://x');
    expect(link.searchParams.get('workspace')).toBe(people[0].ws);
    expect(link.searchParams.get('to')).toBe('/app/inbox?conversation=1');

    sent = [];
    await notifyMembers({ ...base, type: 'APPROVAL' });
    await notifyMembers({ ...base, type: 'MEETING', userIds: [people[1].id, people[2].id] });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    await settle();
    expect(sent.map((s) => s.device).sort()).toEqual(['mate', 'owner']);
    expect(await prisma.notification.count({ where: { userId: people[0].id } })).toBe(2);
  });

  it('announces new customer mail, without flooding', async () => {
    const { org, ws, id: owner } = people[0];
    const mail = async (n: number, over: object = {}, isBulk = false) => {
      const contact = await prisma.contact.create({
        data: { organizationId: org, workspaceId: ws, firstName: `Cy${n}`, email: `c${n}@x.org` },
      });
      const conversation = await prisma.conversation.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          contactId: contact.id,
          subject: `Subject ${n}`,
          unreadCount: 1,
          ...over,
        },
      });
      return {
        organizationId: org,
        workspaceId: ws,
        conversationId: conversation.id,
        messageId: conversation.id,
        fromEmail: contact.email,
        receivedAt: new Date(),
        isBulk,
        isAutomated: false,
      };
    };
    const first = await mail(1);
    await notifyNewEmails([
      first,
      await mail(2, { folder: 'SPAM' }),
      await mail(3, { unreadCount: 0 }),
      await mail(4, {}, true),
      await mail(5, { assignedToId: people[1].id }),
    ]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await settle();
    expect(sent).toMatchObject([{ device: 'owner', title: 'Cy1', body: 'Subject 1' }]);
    expect(sent[0].url).toContain(first.conversationId);

    sent = [];
    await notifyNewEmails(await Promise.all([6, 7, 8, 9].map((n) => mail(n))));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await settle();
    expect(sent).toMatchObject([{ title: '4 new emails' }]);
    expect(await prisma.notification.count({ where: { userId: owner, type: 'EMAIL' } })).toBe(0);
  });

  it('forgets devices that are gone, but not after a hiccup', async () => {
    const [{ id }] = await devices(0);
    const test = () => as(0, request(app).post(`${PUSH}/${id}/test`));
    status = 503;
    expect((await test()).status).toBe(502);
    expect(await devices(0)).toHaveLength(1);
    status = 410;
    expect((await test()).status).toBe(502);
    expect(await devices(0)).toHaveLength(0);
  });

  it('approves a reply from the notification, once and only when allowed', async () => {
    const { org, ws, id: owner } = people[0];
    const base = { organizationId: org, workspaceId: ws };
    await prisma.pushDevice.deleteMany({ where: { userId: { in: [owner, people[1].id] } } });
    const device = (await save(0, subscription('phone2'))).body.data.id as string;
    await save(1, subscription('mate2'));
    await prisma.organizationMember.updateMany({
      where: { organizationId: org, userId: people[1].id },
      data: { role: 'VIEWER' },
    });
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
    });
    let n = 100;
    const ask = async () => {
      n += 1;
      const contact = await prisma.contact.create({
        data: { ...base, firstName: 'Di', email: `d${n}@x.org` },
      });
      const conversation = await prisma.conversation.create({
        data: { ...base, contactId: contact.id, subject: 'Price', channel: 'email' },
      });
      const approval = await prisma.approvalRequest.create({
        data: { ...base, conversationId: conversation.id, proposedReply: 'It costs 10.' },
      });
      vi.mocked(generateRequestDetails).mockClear();
      sent = [];
      await notifyMembers({
        ...base,
        userIds: [people[1].id],
        permission: 'inbox:approve',
        approvalId: approval.id,
        type: 'APPROVAL',
        title: 'Approve reply to Di?',
        body: 'It costs 10.',
        linkUrl: '/app/agents?tab=approvals',
      });
      // The assigned teammate may only view, so the owner is asked
      await vi.waitFor(() => expect(sent.map((s) => s.device)).toEqual(['phone2']));
      const [[, content]] = vi.mocked(generateRequestDetails).mock.calls;
      const token = JSON.parse(String(content)).approveToken as string;
      const tap = (t = token) =>
        request(app).post('/api/v1/notifications/approve').send({ token: t });
      const state = async () =>
        (await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status;
      return { conversation, tap, state };
    };

    const first = await ask();
    mailDown = true;
    expect((await first.tap()).status).toBe(502);
    mailDown = false;
    const taps = await Promise.all([first.tap(), first.tap()]);
    expect(taps.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await first.tap()).status).toBe(409);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toContain('It costs 10.');
    expect(await first.state()).toBe('APPROVED');

    const second = await ask();
    const session = signAccessToken({ sub: owner, email: 'x', isPlatformAdmin: true });
    expect((await second.tap(session)).status).toBe(401);
    expect((await second.tap('rubbish')).status).toBe(401);
    await prisma.message.create({
      data: {
        organizationId: org,
        conversationId: second.conversation.id,
        senderType: 'CONTACT',
        direction: 'INBOUND',
        bodyText: 'Never mind',
      },
    });
    expect((await second.tap()).body.error.message).toMatch(/wrote again/);

    const third = await ask();
    const setRole = (role: 'VIEWER' | 'ORG_OWNER') =>
      prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: owner },
        data: { role },
      });
    await setRole('VIEWER');
    expect((await third.tap()).status).toBe(403);
    await setRole('ORG_OWNER');
    await as(0, request(app).delete(`${PUSH}/${device}`));
    expect((await third.tap()).status).toBe(401);
    expect(await third.state()).toBe('PENDING');
    expect(emails).toHaveLength(1);
  });

  it('keeps the ten most recent devices', async () => {
    for (let i = 0; i < 11; i += 1) await save(0, subscription(`many${i}`));
    expect(await devices(0)).toHaveLength(10);
  });
});
