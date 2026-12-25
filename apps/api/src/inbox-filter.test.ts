import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { prisma } from '@neqtra/database';
import { fetchGmailMessages, type NormalizedEmailMessage } from '@neqtra/integrations';
import { formatInboxQuery, parseInboxQuery } from '@neqtra/types';
import { createApp } from './app.js';
import { classifyFolder } from './modules/inbox/folder-classifier.js';
import { ingestEmail } from './modules/inbox/ingest.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

useMockedFetch();

describe('folder classifier', () => {
  const base = { fromEmail: 'jane@acme.com', subject: 'Hello', bodyText: 'Hi there' };
  it.each([
    ['provider spam', { providerFolder: 'spam' as const }, 'SPAM'],
    ['promotion with list header', { isBulk: true, subject: '50% off everything' }, 'PROMOTIONS'],
    ['newsletter', { isBulk: true, subject: 'Our March digest' }, 'MARKETING'],
    ['receipt from a bulk sender', { isBulk: true, subject: 'Your receipt #123' }, 'INBOX'],
    ['scam', { subject: 'YOU HAVE WON THE LOTTERY', bodyText: "You've won! Claim your prize" }, 'SPAM'],
    // Replies a sales team must never lose
    ['person asking to unsubscribe', { bodyText: 'Please unsubscribe me from this' }, 'INBOX'],
    ['lead asking for a discount', { bodyText: 'Can we get 20% off for a yearly plan?' }, 'INBOX'],
    ['single suspicious phrase', { bodyText: 'Do you offer guaranteed returns?' }, 'INBOX'],
    ['known contact with footer', { isKnownContact: true, isBulk: true, subject: 'Sale ends' }, 'INBOX'],
  ])('%s', (_name, over, folder) => {
    expect(classifyFolder({ ...base, ...over }).folder).toBe(folder);
  });
});

describe('inbox search language', () => {
  const brief = (q: string) =>
    parseInboxQuery(q).map((t) => `${t.negate ? '-' : ''}${t.kind}=${t.value}`);
  it('understands plain English, operators and quotes', () => {
    expect(brief('unread from acme last 7 days')).toEqual(['is=unread', 'from=acme', 'newer=7']);
    expect(brief('in:spam -invoice has:attachment')).toEqual([
      'folder=spam',
      '-text=invoice',
      'has=attachment',
    ]);
    expect(brief('"unread from acme"')).toEqual(['text=unread from acme']);
    expect(brief('after:2026-02-31')).toEqual(['text=after:2026-02-31']);
  });
  it('round-trips, so removing one chip keeps the rest intact', () => {
    for (const q of ['"from today" pricing', 'from:"Acme Corp" -in:spam', 'https://x.com needs reply']) {
      const terms = parseInboxQuery(q);
      expect(parseInboxQuery(formatInboxQuery(terms))).toEqual(terms);
    }
  });
});

describe('Gmail mapping', () => {
  it('keeps folder, direction, multipart text and list headers', async () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/messages?')) {
        expect(u).toContain('includeSpamTrash=true');
        return Response.json({ messages: [{ id: 'm1', threadId: 't1' }] });
      }
      return Response.json({
        id: 'm1',
        threadId: 't1',
        labelIds: ['SPAM', 'UNREAD'],
        internalDate: '1700000000000',
        snippet: 'short',
        payload: {
          mimeType: 'multipart/alternative',
          headers: [
            { name: 'From', value: 'Jane <Jane@Acme.com>' },
            { name: 'To', value: 'Me <Me@X.com>, b@y.com' },
            { name: 'List-Unsubscribe', value: '<https://x>' },
          ],
          parts: [
            { mimeType: 'text/html', body: { data: b64('<b>no</b>') } },
            { mimeType: 'text/plain', body: { data: b64('full text') } },
          ],
        },
      });
    });
    const [msg] = await fetchGmailMessages('token');
    spy.mockRestore();
    expect(msg).toMatchObject({
      providerFolder: 'spam',
      isBulk: true,
      isUnread: true,
      isOutbound: false,
      isArchived: false,
      bodyText: 'full text',
      toEmail: 'me@x.com',
    });
  });
});

describe('Unified Inbox folders', () => {
  const emails = ['a', 'b'].map((x) => `inbox-${x}-${runId}@neqtra-test.com`);
  const tenants: Array<{ token: string; org: string; ws: string }> = [];
  let integration: Parameters<typeof ingestEmail>[0];
  let n = 0;

  const as = (t: number, req: request.Test) =>
    req
      .set('Authorization', `Bearer ${tenants[t].token}`)
      .set('X-Organization-Id', tenants[t].org)
      .set('X-Workspace-Id', tenants[t].ws);
  const mail = (over: Partial<NormalizedEmailMessage>) => {
    n += 1;
    return ingestEmail(integration, {
      externalMessageId: `m${n}-${runId}`,
      externalThreadId: `t${n}-${runId}`,
      fromEmail: `p${n}@example.org`,
      toEmail: 'me@neqtra-test.com',
      subject: `Mail ${n}`,
      bodyText: 'Hello',
      receivedAt: new Date(Date.now() - 60_000 + n * 1000).toISOString(),
      providerFolder: 'other',
      isUnread: true,
      ...over,
    });
  };
  const list = async (params: Record<string, string>, t = 0): Promise<string[]> => {
    const res = await as(t, request(app).get('/api/v1/conversations').query(params));
    expect(res.status).toBe(200);
    return res.body.data.map((c: { subject: string }) => c.subject).sort();
  };
  const idOf = async (subject: string) =>
    (await prisma.conversation.findFirstOrThrow({
      where: { subject, workspaceId: tenants[0].ws },
    })).id;

  beforeAll(async () => {
    for (const email of emails) {
      const res = await request(app).post('/api/v1/auth/register').send({
        email,
        password: 'StrongPassword123!',
        fullName: 'Inbox Owner',
        organizationName: `Inbox ${email}`,
      });
      const org = res.body.data.user.organizations[0];
      tenants.push({ token: res.body.data.accessToken, org: org.id, ws: org.workspaces[0].id });
    }
    integration = await prisma.integration.create({
      data: {
        organizationId: tenants[0].org,
        workspaceId: tenants[0].ws,
        provider: 'GMAIL',
        displayName: 'Gmail',
        status: 'CONNECTED',
      },
    });
    await mail({ subject: 'Pricing question', fromName: 'Jordan', fromEmail: 'jordan@acme.com', bodyText: 'What does the zebra plan cost?' });
    await mail({ subject: 'Flash sale', fromEmail: 'shop@store.com', isBulk: true, bodyText: '30% off' });
    await mail({ subject: 'Weekly digest', fromEmail: 'team@digest.io', isBulk: true });
    await mail({ subject: 'Second digest', fromEmail: 'other@digest.io', isBulk: true });
    await mail({ subject: 'Junk', fromEmail: 'x@junk.biz', providerFolder: 'spam' });
    await mail({ subject: 'Outreach', toEmail: 'lead@corp.com', isOutbound: true, isUnread: false });
    await mail({ subject: 'Old', isUnread: false, isArchived: true, receivedAt: '2020-01-01T00:00:00.000Z' });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: tenants.map((t) => t.org) } } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  it('files each email in its folder and counts them', async () => {
    expect(await list({ folder: 'inbox' })).toEqual(['Outreach', 'Pricing question']);
    expect(await list({ folder: 'promotions' })).toEqual(['Flash sale']);
    expect(await list({ folder: 'marketing' })).toEqual(['Second digest', 'Weekly digest']);
    expect(await list({ folder: 'spam' })).toEqual(['Junk']);
    expect(await list({ folder: 'sent' })).toEqual(['Outreach']);
    expect(await list({ folder: 'archived' })).toEqual(['Old']);
    expect(await list({ folder: 'all' })).not.toContain('Junk');
    const res = await as(0, request(app).get('/api/v1/conversations/folders'));
    expect(res.body.data.counts).toMatchObject({ inbox: 1, promotions: 1, marketing: 2, spam: 1 });
  });

  it('searches message bodies, negates, and filters by reply state and date', async () => {
    expect(await list({ folder: 'inbox', search: 'zebra' })).toEqual(['Pricing question']);
    expect(await list({ folder: 'inbox', search: 'unread from acme last 7 days' })).toEqual(['Pricing question']);
    // Contacts here have no company or last name: NULLs must not drop rows from a negated search
    expect(await list({ folder: 'inbox', search: '-zebra' })).toEqual(['Outreach']);
    expect(await list({ folder: 'inbox', search: 'in:spam' })).toEqual(['Junk']);
    expect(await list({ folder: 'anywhere', search: 'older_than:1y' })).toEqual(['Old']);
    expect(await list({ folder: 'inbox', reply: 'needed' })).toEqual(['Pricing question']);
    expect(await list({ folder: 'inbox', reply: 'waiting' })).toEqual(['Outreach']);
    expect(await list({ folder: 'all', within: '7' })).not.toContain('Old');
    const bad = await as(0, request(app).get('/api/v1/conversations').query({ folder: 'nope' }));
    expect(bad.status).toBe(400);
  });

  it('finds groups of replies', async () => {
    const id = await idOf('Pricing question');
    const setIntent = (intent: 'REQUESTING_PRICING' | null) =>
      prisma.conversation.update({ where: { id }, data: { intent } });
    await setIntent('REQUESTING_PRICING');
    const found = (search: string) => list({ folder: 'inbox', search });
    expect(await found('intent:positive')).toEqual(['Pricing question']);
    expect(await found('intent:negative')).toEqual([]);
    expect(await found('intent:other')).toEqual(['Outreach']);
    expect(await found('-intent:positive')).toEqual(['Outreach']);
    await setIntent(null);
    expect(await found('intent:other')).toEqual(['Outreach', 'Pricing question']);
  });

  it('filters by label, ignoring case in search', async () => {
    await as(0, request(app).patch(`/api/v1/conversations/${await idOf('Pricing question')}`)).send({ tags: ['Hot Lead'] });
    expect(await list({ folder: 'all', label: 'Hot Lead' })).toEqual(['Pricing question']);
    expect(await list({ folder: 'all', search: 'label:"hot lead"' })).toEqual(['Pricing question']);
    expect(await list({ folder: 'all', search: 'label:missing' })).toEqual([]);
  });

  it('learns a domain rule, applies it to existing and future mail, and can be undone', async () => {
    const id = await idOf('Weekly digest');
    const res = await as(0, request(app).post(`/api/v1/conversations/${id}/move`)).send({ folder: 'INBOX', always: 'domain' });
    expect(res.body.data.alsoMoved).toBe(1);
    await mail({ subject: 'Third digest', fromEmail: 'new@digest.io', isBulk: true });
    expect(await list({ folder: 'inbox', search: 'digest' })).toEqual(['Second digest', 'Third digest', 'Weekly digest']);

    const rules = await as(0, request(app).get('/api/v1/conversations/folder-rules'));
    expect(rules.body.data).toHaveLength(1);
    const ruleUrl = `/api/v1/conversations/folder-rules/${rules.body.data[0].id}`;
    expect((await as(1, request(app).delete(ruleUrl))).status).toBe(404);
    expect((await as(0, request(app).delete(ruleUrl))).status).toBe(200);
    await mail({ subject: 'Fourth digest', fromEmail: 'more@digest.io', isBulk: true });
    expect(await list({ folder: 'marketing' })).toEqual(['Fourth digest']);
  });

  it('refuses a domain rule for shared providers', async () => {
    await mail({ subject: 'Personal', fromEmail: 'someone@gmail.com' });
    const url = `/api/v1/conversations/${await idOf('Personal')}/move`;
    expect((await as(0, request(app).post(url)).send({ folder: 'SPAM', always: 'domain' })).status).toBe(400);
    expect(await list({ folder: 'inbox', search: 'Personal' })).toEqual(['Personal']);
  });

  it('keeps manual moves, but a new reply rescues a thread from Trash', async () => {
    const thread = { externalThreadId: `keep-${runId}`, fromEmail: 'k@keep.com', subject: 'Keep' };
    await mail(thread);
    const url = `/api/v1/conversations/${await idOf('Keep')}/move`;
    await as(0, request(app).post(url)).send({ folder: 'MARKETING' });
    await mail(thread);
    expect(await list({ folder: 'marketing', search: 'Keep' })).toEqual(['Keep']);
    await as(0, request(app).post(url)).send({ folder: 'TRASH' });
    expect(await list({ folder: 'trash' })).toEqual(['Keep']);
    await mail(thread);
    expect(await list({ folder: 'inbox', search: 'Keep' })).toEqual(['Keep']);
  });

  it('does not import twice, and replaces a synced draft once it is sent', async () => {
    const draft = { externalMessageId: `d1-${runId}`, externalThreadId: `d-${runId}`, subject: 'Draft', toEmail: 'q@corp.com', isOutbound: true, isUnread: false };
    expect(await mail({ ...draft, isDraft: true })).not.toBeNull();
    expect(await mail({ ...draft, isDraft: true })).toBeNull();
    expect(await list({ folder: 'drafts' })).toEqual(['Draft']);
    await mail({ ...draft, externalMessageId: `d2-${runId}` });
    expect(await list({ folder: 'drafts' })).toEqual([]);
    expect(await list({ folder: 'sent', search: 'Draft' })).toEqual(['Draft']);
  });

  it('keeps spam senders out of contacts and tenants isolated', async () => {
    const contacts = await as(0, request(app).get('/api/v1/contacts?limit=100'));
    const addresses = contacts.body.data.map((c: { email: string }) => c.email);
    expect(addresses).toContain('jordan@acme.com');
    expect(addresses).not.toContain('x@junk.biz');

    expect(await list({ folder: 'anywhere' }, 1)).toEqual([]);
    const url = `/api/v1/conversations/${await idOf('Junk')}/move`;
    expect((await as(1, request(app).post(url)).send({ folder: 'INBOX' })).status).toBe(404);
  });
});
