import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMockedFetch } from './test-fetch.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import { prisma } from '@neqtra/database';
import { zonedToUtc } from '@neqtra/integrations';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { MockAIProviderTransport } from '@neqtra/ai-engine';
import { setAITransportForTests } from './modules/ai/ai.runtime.js';
import { autoReplyTo } from './modules/inbox/auto-reply.js';
import { getBookingContext, syncMeetingsFromCalendar } from './modules/meetings/booking.service.js';
import { fillTemplate, sendDueReminders } from './modules/meetings/reminders.js';
import { listSlots, DEFAULT_WORKING_HOURS } from './modules/meetings/slots.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const guestEmail = `ada-${runId}@example.org`;

interface FakeEvent {
  id: string;
  status: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  hangoutLink?: string;
  attendees?: Array<{ email: string; responseStatus?: string; self?: boolean }>;
  [key: string]: unknown;
}

const google = {
  events: new Map<string, FakeEvent>(),
  /** Status returned for requests with this method. */
  fail: {} as Record<string, number>,
  calls: [] as string[],
  /** Events in a second calendar. */
  other: [] as FakeEvent[],
  emails: [] as string[],
  mailDown: false,
  block(id: string, start: string, end: string, over: Partial<FakeEvent> = {}) {
    google.events.set(id, {
      id,
      status: 'confirmed',
      start: { dateTime: start },
      end: { dateTime: end },
      ...over,
    });
  },
};

useMockedFetch();

describe('Slots', () => {
  const base = {
    workingHours: DEFAULT_WORKING_HOURS,
    durationMin: 30,
    bufferMin: 0,
    busy: [],
  };
  it('follows the local clock through daylight saving', () => {
    expect(zonedToUtc('2027-03-12', 540, 'America/New_York').toISOString()).toBe(
      '2027-03-12T14:00:00.000Z'
    );
    expect(zonedToUtc('2027-03-15', 540, 'America/New_York').toISOString()).toBe(
      '2027-03-15T13:00:00.000Z'
    );
    expect(zonedToUtc('2027-01-04', 540, 'Asia/Kolkata').toISOString()).toBe(
      '2027-01-04T03:30:00.000Z'
    );
  });
  it('lets a special day override a longer holiday', () => {
    const slots = listSlots({
      ...base,
      from: new Date('2027-01-04T00:00:00Z'),
      to: new Date('2027-01-08T00:00:00Z'),
      timezone: 'UTC',
      overrides: [
        { from: '2027-01-04', to: '2027-01-07', hours: null },
        { from: '2027-01-06', to: '2027-01-06', hours: { start: '10:00', end: '11:00' } },
      ],
    });
    expect(slots.map((s) => s.start.toISOString())).toEqual([
      '2027-01-06T10:00:00.000Z',
      '2027-01-06T10:30:00.000Z',
    ]);
  });
  it('skips days off and keeps the gap around busy times', () => {
    const slots = listSlots({
      ...base,
      from: new Date('2027-01-02T00:00:00Z'), // Saturday
      to: new Date('2027-01-05T00:00:00Z'), // until the end of Monday
      timezone: 'UTC',
      bufferMin: 10,
      busy: [{ start: new Date('2027-01-04T10:00:00Z'), end: new Date('2027-01-04T10:30:00Z') }],
    });
    expect(slots).toHaveLength(16);
    const taken = slots.filter((s) => !s.available).map((s) => s.start.toISOString().slice(11, 16));
    expect(taken).toEqual(['09:30', '10:00', '10:30']);
  });
});

describe('Bookings', () => {
  let token = '';
  let org = '';
  let ws = '';
  let userId = '';
  let calendarId = '';
  let slug = '';
  let manage = '';
  let slots: string[] = [];

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);
  const pub = '/api/v1/public/booking';
  const freeSlots = async (path = `${slug}/call`) =>
    (await request(app).get(`${pub}/${path}/slots`)).body.data as string[];
  const bookAsGuest = (startTime: string, over: object = {}) =>
    request(app)
      .post(`${pub}/${slug}/call`)
      .send({ startTime, name: 'Ada', email: guestEmail, timezone: 'Europe/London', ...over });
  const settings = (body: object) => as(request(app).patch('/api/v1/meetings/settings')).send(body);

  beforeAll(async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: `book-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: 'Host',
      organizationName: `Book ${runId}`,
    });
    token = reg.body.data.accessToken;
    userId = reg.body.data.user.id;
    org = reg.body.data.user.organizations[0].id;
    allowOutbound(org);
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
  });

  beforeEach(() => {
    google.fail = {};
    google.calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/messages/send')) {
        if (google.mailDown) return new Response('', { status: 400 });
        google.emails.push(Buffer.from(JSON.parse(String(init?.body)).raw, 'base64url').toString());
        return Response.json({ id: crypto.randomUUID(), threadId: crypto.randomUUID() });
      }
      if (url.pathname.endsWith('/calendarList')) {
        return Response.json({
          items: [{ id: 'team@x', summary: 'Team' }, { id: 'me@x', summary: 'Me', primary: true }],
        });
      }
      if (url.pathname.includes('/calendars/team%40x/')) {
        return Response.json({ timeZone: 'UTC', items: google.other });
      }
      if (url.pathname.includes('/calendars/gone/')) return new Response('', { status: 404 });
      expect(url.pathname).toMatch(/^\/calendar\/v3\/calendars\/primary\/events/);
      const id = url.pathname.split('/events/')[1];
      const method = init?.method ?? 'GET';
      google.calls.push(`${method}${url.searchParams.get('sendUpdates') === 'all' ? ' notify' : ''}`);
      if (google.fail[method]) return new Response('', { status: google.fail[method] });
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (method === 'POST') {
        const event = { ...body, status: 'confirmed', hangoutLink: 'https://meet.google.com/x' };
        google.events.set(body.id, event);
        return Response.json(event);
      }
      if (!id) {
        const [from, to] = [url.searchParams.get('timeMin')!, url.searchParams.get('timeMax')!];
        const at = (t: { dateTime?: string; date?: string }) => Date.parse(t.dateTime ?? t.date!);
        return Response.json({
          timeZone: 'UTC',
          items: [...google.events.values()].filter(
            (e) => at(e.start) < Date.parse(to) && at(e.end) > Date.parse(from)
          ),
        });
      }
      const event = google.events.get(id);
      if (!event) return new Response('', { status: 404 });
      if (method === 'DELETE') {
        google.events.delete(id);
        return new Response(null, { status: 204 });
      }
      Object.assign(event, body);
      return Response.json(event);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: org } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('starts switched off, in the user’s time zone, and needs a calendar', async () => {
    const res = await as(request(app).get('/api/v1/meetings/settings?timezone=Asia/Kolkata'));
    expect(res.body.data).toMatchObject({
      enabled: false,
      timezone: 'Asia/Kolkata',
      calendar: null,
      urlIsPublic: false,
    });
    slug = res.body.data.slug;
    expect((await request(app).get(`${pub}/${slug}`)).status).toBe(404);
    expect((await settings({ enabled: true })).body.error.code).toBe('CALENDAR_REQUIRED');

    calendarId = (
      await prisma.integration.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          provider: 'GOOGLE_CALENDAR',
          displayName: 'me@mybiz.com',
          status: 'CONNECTED',
          oauthTokens: {
            create: {
              organizationId: org,
              encryptedAccessToken: encryptSecret('t', env.ENCRYPTION_KEY),
            },
          },
        },
      })
    ).id;
    const everyDay = Array(7).fill({ start: '09:00', end: '17:00' });
    expect((await settings({ workingHours: [{ start: '17:00', end: '09:00' }] })).status).toBe(400);
    const on = await settings({ enabled: true, timezone: 'UTC', workingHours: everyDay });
    expect(on.body.data).toMatchObject({ enabled: true, calendar: 'me@mybiz.com' });
    const page = await request(app).get(`${pub}/${slug}`);
    expect(page.body.data).toEqual({
      host: `Book ${runId}`,
      types: [{ slug: 'call', name: 'Intro call', description: null, durationMin: 30 }],
    });
  });

  it('offers only times that are free in Google Calendar', async () => {
    const before = await freeSlots();
    const day = before[40].slice(0, 10);
    const span = [`${day}T10:00:00Z`, `${day}T11:00:00Z`] as const;
    const has = async (time: string) => (await freeSlots()).includes(`${day}T${time}:00.000Z`);

    google.block('x', ...span, { transparency: 'transparent' });
    expect(await has('10:00')).toBe(true);
    google.block('x', ...span, { attendees: [{ email: 'me', self: true, responseStatus: 'declined' }] });
    expect(await has('10:00')).toBe(true);
    google.block('x', ...span);
    expect(await has('10:00')).toBe(false);
    expect(await has('11:00')).toBe(false); // too close after it
    expect(await has('11:30')).toBe(true);
    const nextDay = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
    google.block('x', '', '', { start: { date: day }, end: { date: nextDay } });
    expect((await freeSlots()).some((s) => s.startsWith(day))).toBe(false);
    google.events.clear();
  });

  it('books for a guest: event, invitation, lead and notification', async () => {
    slots = await freeSlots();
    const res = await bookAsGuest(slots[40], { notes: 'Hello' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'CONFIRMED',
      meetingUrl: 'https://meet.google.com/x',
    });
    expect(res.body.data).not.toHaveProperty('id');
    manage = res.body.data.manageToken;
    expect(google.calls).toContain('POST notify');
    const [event] = [...google.events.values()];
    const host = `book-${runId}@neqtra-test.com`;
    expect(event.attendees).toEqual([
      { email: guestEmail, displayName: 'Ada' },
      { email: host, displayName: 'Host' },
    ]);
    // The app isn't reachable from outside here, so no dead link in the email
    expect(event.description).toBe(`You will speak with: Host\nEmail: ${host}`);
    expect(res.body.data.contact).toEqual({
      fullName: 'Host',
      jobTitle: null,
      email: host,
      phone: null,
    });

    const lead = await prisma.lead.findFirstOrThrow({
      where: { workspaceId: ws, contact: { email: guestEmail } },
      include: { meetings: true },
    });
    expect(lead.status).toBe('Meeting Booked');
    expect(lead.meetings).toHaveLength(1);
    expect(await prisma.notification.count({ where: { userId, type: 'MEETING' } })).toBe(1);
    expect(await freeSlots()).not.toContain(slots[40]);
    const list = await as(request(app).get('/api/v1/meetings'));
    expect(JSON.stringify(list.body)).not.toContain(manage);
  });

  it('never gives the same time to two people', async () => {
    const results = await Promise.all(
      ['b', 'c', 'd'].map((n) => bookAsGuest(slots[60], { email: `${n}-${runId}@example.org` }))
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(google.events.size).toBe(2);
    expect((await bookAsGuest(slots[40])).status).toBe(409);
  });

  it('refuses times that were never offered, and unsafe or excessive requests', async () => {
    const odd = new Date(Date.parse(slots[80]) + 7 * 60_000).toISOString();
    expect((await bookAsGuest(odd)).status).toBe(409);
    expect((await bookAsGuest(new Date(Date.now() - 86_400_000).toISOString())).status).toBe(409);
    expect((await bookAsGuest(slots[80], { name: 'Win http://x.co' })).status).toBe(400);
    expect((await bookAsGuest(slots[80], { email: 'nope' })).status).toBe(400);
    const many = `many-${runId}@example.org`;
    for (const i of [90, 100, 110]) {
      expect((await bookAsGuest(slots[i], { email: many })).status).toBe(201);
    }
    expect((await bookAsGuest(slots[120], { email: many })).status).toBe(409);
  });

  it('keeps nothing when Google fails, and hides why from guests', async () => {
    const before = await prisma.meeting.count({ where: { workspaceId: ws } });
    const contacts = await prisma.contact.count({ where: { workspaceId: ws } });
    google.fail = { POST: 500 };
    const res = await bookAsGuest(slots[130], { email: `new-${runId}@example.org` });
    expect(res.status).toBe(503);
    expect(res.body.error.message).not.toMatch(/google|mybiz/i);
    expect(google.calls.at(-1)).toBe('DELETE notify');
    expect(await prisma.meeting.count({ where: { workspaceId: ws } })).toBe(before);
    expect(await prisma.contact.count({ where: { workspaceId: ws } })).toBe(contacts);
    google.fail = { GET: 403 };
    expect((await request(app).get(`${pub}/${slug}/call/slots`)).status).toBe(503);
  });

  it('lets the guest move and cancel with their private link', async () => {
    expect((await request(app).get(`${pub}/manage/wrong`)).status).toBe(404);
    // Its own time must not block a move by half an hour
    const next = new Date(Date.parse(slots[40]) + 30 * 60_000).toISOString();
    expect(await freeSlots(`manage/${manage}`)).toContain(next);

    google.fail = { PATCH: 500 };
    const move = () =>
      request(app).post(`${pub}/manage/${manage}/reschedule`).send({ startTime: next });
    expect((await move()).status).toBe(503);
    const info = () => request(app).get(`${pub}/manage/${manage}`);
    expect((await info()).body.data.startTime).toBe(slots[40]);
    google.fail = {};
    expect((await move()).body.data.startTime).toBe(next);
    expect(google.calls).toContain('PATCH notify');

    const cancelled = await request(app).post(`${pub}/manage/${manage}/cancel`);
    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(await freeSlots()).toContain(slots[40]);
    expect((await move()).status).toBe(409);
  });

  it('lets the team book, move and cancel, but not over a Google event', async () => {
    const at = (h: string) => `2027-06-02T${h}:00.000Z`;
    google.block('busy', at('10:00'), at('11:00'));
    const book = (startTime: string, endTime: string, over: object = {}) =>
      as(request(app).post('/api/v1/meetings')).send({
        title: 'Demo',
        guestEmail: `team-${runId}@example.org`,
        startTime,
        endTime,
        ...over,
      });
    expect((await book(at('10:30'), at('11:30'))).status).toBe(409);
    expect((await book(at('12:00'), at('11:30'))).status).toBe(400);
    expect((await book(at('12:00'), at('12:30'), { leadId: crypto.randomUUID() })).status).toBe(404);
    const ok = await book(at('12:00'), at('12:45'));
    expect(ok.body.data.status).toBe('CONFIRMED');
    const path = `/api/v1/meetings/${ok.body.data.id}`;
    const moved = await as(request(app).post(`${path}/reschedule`)).send({ startTime: at('12:15') });
    expect(moved.body.data.endTime).toBe(at('13:00'));
    expect((await as(request(app).post(`${path}/cancel`))).body.data.status).toBe('CANCELLED');
    expect([...google.events.keys()]).toContain('busy');
  });

  it('follows changes made in Google Calendar', async () => {
    const [first, second] = await prisma.meeting.findMany({
      where: { workspaceId: ws, guestEmail: `many-${runId}@example.org` },
      orderBy: { startTime: 'asc' },
    });
    google.events.delete(first.externalEventId!);
    const event = google.events.get(second.externalEventId!)!;
    event.start = { dateTime: '2027-07-01T08:00:00Z' };
    event.end = { dateTime: '2027-07-01T09:00:00Z' };
    event.attendees = [{ email: second.guestEmail!, responseStatus: 'declined' }];
    await syncMeetingsFromCalendar();
    const find = (id: string) => prisma.meeting.findUniqueOrThrow({ where: { id } });
    expect((await find(first.id)).status).toBe('CANCELLED');
    expect(await find(second.id)).toMatchObject({
      startTime: new Date('2027-07-01T08:00:00Z'),
      guestResponse: 'declined',
    });
    // A temporary failure must not look like a deletion
    google.fail = { GET: 503 };
    await syncMeetingsFromCalendar();
    expect((await find(second.id)).status).toBe('CONFIRMED');
  });

  it('offers several meeting types, each with its own length and hours', async () => {
    const add = (body: object) => as(request(app).post('/api/v1/meetings/types')).send(body);
    const demo = await add({
      name: 'Product demo',
      durationMin: 60,
      workingHours: Array(7).fill({ start: '13:00', end: '15:00' }),
    });
    expect(demo.body.data.slug).toBe('product-demo');
    expect((await add({ name: 'Product demo', durationMin: 15 })).body.data.slug).toBe('product-demo-2');
    const times = (await freeSlots(`${slug}/product-demo`)).map((t) => t.slice(11, 16));
    expect([...new Set(times)].sort()).toEqual(['13:00', '13:30', '14:00']);

    const path = `/api/v1/meetings/types/${demo.body.data.id}`;
    await as(request(app).patch(path)).send({ enabled: false, name: 'Demo' });
    expect((await request(app).get(`${pub}/${slug}/product-demo/slots`)).status).toBe(404);
    expect((await as(request(app).delete(path))).status).toBe(200);
    const other = await prisma.meetingType.findFirstOrThrow({
      where: { workspaceId: ws, slug: 'product-demo-2' },
    });
    await as(request(app).delete(`/api/v1/meetings/types/${other.id}`));
    const last = await prisma.meetingType.findFirstOrThrow({ where: { workspaceId: ws } });
    expect((await as(request(app).delete(`/api/v1/meetings/types/${last.id}`))).status).toBe(400);
  });

  it('respects days off and extra calendars', async () => {
    const day = (await freeSlots()).at(-20)!.slice(0, 10);
    const onDay = async () => (await freeSlots()).filter((t) => t.startsWith(day)).length;
    expect(await onDay()).toBeGreaterThan(3);
    await settings({ dateOverrides: [{ from: day, to: day, hours: null }] });
    expect(await onDay()).toBe(0);
    expect((await settings({ dateOverrides: [{ from: day, to: '2020-01-01', hours: null }] })).status).toBe(400);
    await settings({ dateOverrides: [] });

    const list = await as(request(app).get('/api/v1/meetings/calendars'));
    expect(list.body.data.map((c: { id: string }) => c.id)).toEqual(['me@x', 'team@x']);
    google.other = [
      {
        id: 'o',
        status: 'confirmed',
        start: { dateTime: `${day}T00:00:00Z` },
        end: { dateTime: `${day}T23:59:00Z` },
      },
    ];
    expect(await onDay()).toBeGreaterThan(3);
    await settings({ extraCalendars: ['team@x', 'gone'] });
    expect(await onDay()).toBe(0);
    await settings({ extraCalendars: [] });
  });

  describe('reminders', () => {
    const hour = 3_600_000;
    let start = 0;
    const meeting = (over: object = {}) =>
      prisma.meeting.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          title: 'Intro call: Bo',
          guestName: 'Bo',
          guestEmail: `bo-${runId}@example.org`,
          guestTimezone: 'America/New_York',
          status: 'CONFIRMED',
          meetingUrl: 'https://meet.google.com/x',
          startTime: new Date(start),
          endTime: new Date(start + hour / 2),
          scheduledAt: new Date(start - 72 * hour),
          ...over,
        },
      });
    const at = (before: number) => sendDueReminders(new Date(start - before * hour));

    beforeAll(async () => {
      start = Date.parse('2028-03-01T15:00:00Z');
      expect((await settings({ remindersOn: true })).body.error.code).toBe('MAILBOX_REQUIRED');
      await prisma.integration.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          provider: 'GMAIL',
          displayName: 'me@mybiz.com',
          status: 'CONNECTED',
          oauthTokens: {
            create: {
              organizationId: org,
              encryptedAccessToken: encryptSecret('t', env.ENCRYPTION_KEY),
            },
          },
        },
      });
      expect((await settings({ remindersOn: true })).status).toBe(200);
    });
    beforeEach(async () => {
      google.emails = [];
      google.mailDown = false;
      await prisma.meeting.deleteMany({ where: { guestEmail: `bo-${runId}@example.org` } });
    });

    it('sends each one once, in the guest’s time zone', async () => {
      await meeting();
      await at(30);
      expect(google.emails).toHaveLength(0);
      await Promise.all([at(24), at(24)]);
      await at(10);
      expect(google.emails).toHaveLength(1);
      expect(google.emails[0]).toContain(`bo-${runId}@example.org`);
      await at(1);
      await at(0.5);
      expect(google.emails).toHaveLength(2);
      await at(-1);
      expect(google.emails).toHaveLength(2);
    });

    it('sends only the latest after a pause, and none for a late booking', async () => {
      await meeting();
      await at(0.5);
      expect(google.emails).toHaveLength(1);
      await prisma.meeting.deleteMany({ where: { guestEmail: `bo-${runId}@example.org` } });
      await meeting({ scheduledAt: new Date(start - 0.8 * hour) });
      await at(0.5);
      expect(google.emails).toHaveLength(1);
    });

    it('skips cancelled and declined meetings', async () => {
      await meeting({ status: 'CANCELLED' });
      await meeting({ guestResponse: 'declined' });
      await at(1);
      expect(google.emails).toHaveLength(0);
    });

    it('tries again when the mailbox fails, but not forever', async () => {
      await meeting();
      google.mailDown = true;
      await at(24);
      google.mailDown = false;
      await at(24);
      expect(google.emails).toHaveLength(1);
      google.mailDown = true;
      const told = () =>
        prisma.notification.count({
          where: { organizationId: org, title: { startsWith: 'Reminder to' } },
        });
      await at(1);
      expect(await told()).toBe(0);
      for (let i = 0; i < 3; i += 1) await at(1);
      expect(await told()).toBe(1);
      google.mailDown = false;
      await at(1);
      expect(google.emails).toHaveLength(1);
    });

    it('fills in the wording and drops lines without a value', () => {
      const values = { name: 'Bo {link}', link: null };
      expect(fillTemplate('Hi {name}\n\nJoin: {link}\n\nBye {other}', values)).toBe(
        'Hi Bo {link}\n\nBye {other}'
      );
    });
  });

  describe('assigned person and meeting link', () => {
    let mate = '';
    let mateMail = '';
    let day = 1;
    const emailTo = () => google.emails.map((e) => decode(e));
    const decode = (raw: string) => {
      const body = raw.split(/\r?\n\r?\n/).slice(1).join('\n');
      return `${raw}\n${Buffer.from(body.replace(/\s/g, ''), 'base64').toString()}`;
    };
    const book = (over: object = {}) => {
      day += 1;
      const date = `2029-03-${String(day).padStart(2, '0')}`;
      return as(request(app).post('/api/v1/meetings')).send({
        title: 'Plan',
        guestName: 'Eve',
        guestEmail: `eve-${runId}@example.org`,
        startTime: `${date}T10:00:00Z`,
        endTime: `${date}T10:30:00Z`,
        timezone: 'UTC',
        ...over,
      });
    };

    beforeAll(async () => {
      mateMail = `raj-${runId}@neqtra-test.com`;
      const reg = await request(app).post('/api/v1/auth/register').send({
        email: mateMail,
        password: 'StrongPassword123!',
        fullName: 'Raj Kumar',
        organizationName: `Raj ${runId}`,
      });
      mate = reg.body.data.user.id;
      const profile = (body: object) =>
        request(app)
          .patch('/api/v1/auth/me')
          .set('Authorization', `Bearer ${reg.body.data.accessToken}`)
          .send(body);
      expect((await profile({ jobTitle: 'Evil\nBcc: x@y.z' })).status).toBe(400);
      expect((await profile({ phone: 'call me' })).status).toBe(400);
      const saved = await profile({ jobTitle: 'Sales manager', phone: '+91 98765 43210' });
      expect(saved.body.data.user).toMatchObject({ jobTitle: 'Sales manager' });
    });
    beforeEach(() => {
      google.emails = [];
      google.mailDown = false;
    });
    afterAll(async () => {
      await prisma.organization.deleteMany({ where: { members: { some: { userId: mate } }, id: { not: org } } });
      await prisma.user.deleteMany({ where: { id: mate } });
    });

    it('only lets team members take a meeting', async () => {
      expect((await book({ hostId: mate })).status).toBe(400);
      await prisma.organizationMember.create({ data: { organizationId: org, userId: mate } });
      expect(google.emails).toHaveLength(0);
    });

    it('emails the customer the link and the person, and tells that person', async () => {
      const res = await book({ hostId: mate });
      expect(res.body.data).toMatchObject({ hostId: mate, detailsSentAt: expect.any(String) });
      expect(google.emails).toHaveLength(1);
      const [mail] = emailTo();
      for (const part of [
        `eve-${runId}@example.org`,
        'https://meet.google.com/x',
        'Raj Kumar, Sales manager',
        mateMail,
        '+91 98765 43210',
      ]) {
        expect(mail).toContain(part);
      }
      const told = await prisma.notification.findMany({ where: { userId: mate } });
      expect(told).toHaveLength(1);
      expect(told[0].body).toContain(`Customer: Eve, eve-${runId}@example.org`);
      const event = google.events.get(res.body.data.externalEventId)!;
      expect(event.attendees!.map((a) => a.email)).toEqual([`eve-${runId}@example.org`, mateMail]);
    });

    it('moves a meeting to someone else and keeps the customer’s answer', async () => {
      const { id, externalEventId } = (await book()).body.data;
      await prisma.meeting.update({ where: { id }, data: { guestResponse: 'accepted' } });
      const assign = () =>
        as(request(app).post(`/api/v1/meetings/${id}/assign`)).send({ hostId: mate });
      expect((await assign()).body.data.hostId).toBe(mate);
      await assign();
      expect(google.emails).toHaveLength(2);
      const event = google.events.get(externalEventId)!;
      expect(event.attendees![0]).toMatchObject({ responseStatus: 'accepted' });
      expect(event.description).toContain('Raj Kumar');
      expect(event.hangoutLink).toBeTruthy();
    });

    it('picks whoever is set for the meeting type, then whoever handles the customer', async () => {
      const type = await prisma.meetingType.findFirstOrThrow({ where: { workspaceId: ws } });
      const email = `fay-${runId}@example.org`;
      const contact = await prisma.contact.create({
        data: { organizationId: org, workspaceId: ws, firstName: 'Fay', email },
      });
      await prisma.lead.create({
        data: { organizationId: org, workspaceId: ws, contactId: contact.id, ownerId: mate },
      });
      const hostOf = async (over: object) => (await book(over)).body.data.hostId;
      expect(await hostOf({ guestEmail: email })).toBe(mate);
      const set = (hostId: string | null) =>
        as(request(app).patch(`/api/v1/meetings/types/${type.id}`)).send({ hostId });
      expect((await set(crypto.randomUUID())).status).toBe(400);
      await set(userId);
      expect(await hostOf({ guestEmail: email, meetingTypeId: type.id })).toBe(userId);
      await set(null);
      expect(await hostOf({})).toBe(userId);
    });

    it('books anyway when the email fails, can send it later, and can be switched off', async () => {
      google.mailDown = true;
      const { id, status, detailsSentAt } = (await book()).body.data;
      expect({ status, detailsSentAt }).toEqual({ status: 'CONFIRMED', detailsSentAt: null });
      const send = () => as(request(app).post(`/api/v1/meetings/${id}/send-details`));
      expect((await send()).status).toBe(502);
      google.mailDown = false;
      expect((await send()).status).toBe(200);
      expect(google.emails).toHaveLength(1);
      await settings({ sendDetails: false });
      await book();
      expect(google.emails).toHaveLength(1);
      await settings({ sendDetails: true });
    });
  });

  describe('agent', () => {
    const ask = (email: string, choice?: object) =>
      getBookingContext({
        workspaceId: ws,
        guest: { email, name: 'Cy' },
        readChosenTime: choice ? async () => choice as never : undefined,
      });
    const asChoice = (iso: string, over: object = {}) => ({
      date: iso.slice(0, 10),
      time: iso.slice(11, 16),
      timezone: null,
      ...over,
    });
    let chosen: object = { chosen: false };
    let agentId = '';
    let n = 0;

    const incoming = async () => {
      n += 1;
      const email = `cy${n}-${runId}@example.org`;
      const contact = await prisma.contact.create({
        data: { organizationId: org, workspaceId: ws, firstName: 'Cy', email },
      });
      const conversation = await prisma.conversation.create({
        data: {
          organizationId: org,
          workspaceId: ws,
          contactId: contact.id,
          channel: 'email',
          subject: 'Call',
          messages: {
            create: {
              organizationId: org,
              senderType: 'CONTACT',
              direction: 'INBOUND',
              bodyText: 'That meeting time works',
              deliveryStatus: 'DELIVERED',
            },
          },
        },
        include: { messages: true },
      });
      return {
        email,
        conversationId: conversation.id,
        ingested: {
          organizationId: org,
          workspaceId: ws,
          conversationId: conversation.id,
          messageId: conversation.messages[0].id,
          fromEmail: email,
          receivedAt: new Date(),
          isBulk: false,
          isAutomated: false,
        } as Parameters<typeof autoReplyTo>[0],
      };
    };
    const bookedFor = (guest: string) =>
      prisma.meeting.findMany({ where: { workspaceId: ws, guestEmail: guest } });
    const generate = (conversationId: string) =>
      as(request(app).post('/api/v1/ai/replies/generate')).send({ conversationId });
    const approve = (id: string, body: object = {}) =>
      as(request(app).post(`/api/v1/ai/approvals/${id}/approve`)).send(body);

    beforeAll(async () => {
      vi.stubEnv('OPENAI_API_KEY', 'test-key');
      const mock = new MockAIProviderTransport();
      const complete = mock.complete.bind(mock);
      mock.complete = async (req) => {
        const res = await complete(req);
        return req.messages[0].content.includes('"chosen_time"')
          ? { ...res, content: JSON.stringify({ chosen_time: chosen }) }
          : res;
      };
      setAITransportForTests(mock);
      agentId = (
        await prisma.aIAgent.create({
          data: {
            organizationId: org,
            workspaceId: ws,
            name: 'Booker',
            type: 'MEETING_BOOKING',
            status: 'ACTIVE',
            executionMode: 'AUTONOMOUS',
            configuration: { create: { systemInstructions: 'Be kind.' } },
          },
        })
      ).id;
    });
    beforeEach(() => {
      google.emails = [];
      google.mailDown = false;
    });
    afterAll(() => {
      setAITransportForTests(null);
      vi.unstubAllEnvs();
    });

    it('offers real times, and nothing when switched off', async () => {
      const text = (await ask(`many-${runId}@example.org`))!.instructions;
      expect(text).toMatch(/already has a meeting booked/);
      expect(text).toMatch(/30-minute call .*time zone UTC: \w+day \d+ \w+/);
      expect(text).not.toContain('localhost');
      google.fail = { GET: 500 };
      expect(await ask('x@example.org')).toBeNull();
    });

    it('turns a chosen free time into a booking, and nothing else', async () => {
      const [free] = await freeSlots();
      const yes = (await ask('x@example.org', asChoice(free)))!;
      expect(yes.proposal).toMatchObject({ start: free, title: 'Intro call: Cy', timezone: 'UTC' });
      const local = new Date(Date.parse(free) + 5.5 * 3_600_000).toISOString();
      const abroad = await ask('x@example.org', asChoice(local, { timezone: 'Asia/Kolkata' }));
      expect(abroad!.proposal?.start).toBe(free);
      const no = (await ask('x@example.org', asChoice(`${free.slice(0, 10)}T03:00`)))!;
      expect(no.proposal).toBeNull();
      expect(no.instructions).toContain('not available');
      // Someone with a meeting probably wants to move it
      expect((await ask(`many-${runId}@example.org`, asChoice(free)))!.proposal).toBeNull();
      await settings({ agentBooking: 'OFF' });
      expect((await ask('x@example.org', asChoice(free)))!.proposal).toBeNull();
      await settings({ agentBooking: 'APPROVAL' });
    });

    it('books when the reply is approved, once, even if sending fails first', async () => {
      const free = (await freeSlots())[2];
      chosen = { chosen: true, ...asChoice(free) };
      const { email, conversationId } = await incoming();
      const { approvalRequest } = (await generate(conversationId)).body.data;
      expect(approvalRequest.proposedMeeting.start).toBe(free);
      expect(await bookedFor(email)).toHaveLength(0);
      expect(google.emails).toHaveLength(0);

      google.mailDown = true;
      expect((await approve(approvalRequest.id)).status).toBe(502);
      google.mailDown = false;
      expect((await approve(approvalRequest.id)).body.data.delivered).toBe(true);
      const meetings = await bookedFor(email);
      expect(meetings).toHaveLength(1);
      expect(meetings[0]).toMatchObject({ status: 'CONFIRMED', conversationId });
      // The link and the person are in the reply itself, not in a second email
      expect(google.emails).toHaveLength(1);
      expect(meetings[0].detailsSentAt).not.toBeNull();
      const reply = await prisma.message.findFirstOrThrow({
        where: { conversationId, direction: 'OUTBOUND' },
      });
      expect(reply.bodyText).toContain('Join the video call: https://meet.google.com/x');
      expect(reply.bodyText).toContain('You will speak with: Host');
    });

    it('sends nothing when the time was taken meanwhile, unless told to skip the booking', async () => {
      const free = (await freeSlots())[4];
      chosen = { chosen: true, ...asChoice(free) };
      const { email, conversationId } = await incoming();
      const { approvalRequest } = (await generate(conversationId)).body.data;
      google.block('late', free, new Date(Date.parse(free) + 1_800_000).toISOString());
      expect((await approve(approvalRequest.id)).status).toBe(409);
      expect(google.emails).toHaveLength(0);
      const skip = await approve(approvalRequest.id, { withoutMeeting: true, editedReply: 'Sorry!' });
      expect(skip.status).toBe(200);
      expect(google.emails).toHaveLength(1);
      expect(await bookedFor(email)).toHaveLength(0);
    });

    it('books by itself only when allowed to', async () => {
      await prisma.workspace.update({
        where: { id: ws },
        data: { autoReplyMode: 'SEND', autoReplySince: new Date(Date.now() - 60_000) },
      });
      const run = async (index: number) => {
        chosen = { chosen: true, ...asChoice((await freeSlots())[index]) };
        const { email, ingested } = await incoming();
        return { outcome: await autoReplyTo(ingested), meetings: await bookedFor(email) };
      };
      expect(await run(8)).toMatchObject({ outcome: 'needs_approval', meetings: [] });
      await settings({ agentBooking: 'AUTO' });
      const auto = await run(8);
      expect(auto.outcome).toBe('sent');
      expect(auto.meetings).toMatchObject([{ status: 'CONFIRMED' }]);
      google.emails = [];
      google.fail = { POST: 500 };
      expect(await run(12)).toMatchObject({ outcome: 'needs_approval', meetings: [] });
      expect(google.emails).toHaveLength(0);
      expect(agentId).toBeTruthy();
    });

    it('drafts a message after a missed or cancelled meeting, and never sends it alone', async () => {
      const booked = async () => {
        const { email, conversationId } = await incoming();
        const start = new Date((await freeSlots())[20]);
        const meeting = await prisma.meeting.create({
          data: {
            organizationId: org,
            workspaceId: ws,
            conversationId,
            title: 'Call',
            guestEmail: email,
            startTime: start,
            endTime: new Date(start.getTime() + 1_800_000),
            status: 'CONFIRMED',
            manageToken: crypto.randomUUID(),
          },
        });
        return { ...meeting, conversationId };
      };
      const waiting = (conversationId: string) =>
        prisma.approvalRequest.findMany({ where: { conversationId, status: 'PENDING' } });
      const noShow = (id: string) => as(request(app).post(`/api/v1/meetings/${id}/no-show`));

      const quiet = await booked();
      expect((await noShow(quiet.id)).body.data.status).toBe('NO_SHOW');
      expect(await waiting(quiet.conversationId)).toHaveLength(0);

      await as(request(app).patch(`/api/v1/workspaces/${ws}`)).send({
        companyProfile: {
          meetingFlows: {
            noShowEnabled: true,
            noShowTemplate: 'Hi {{firstName}}, we missed you $& today.',
            cancelEnabled: true,
            cancelTemplate: 'Hi {{firstName}}, another time?',
          },
        },
      });
      const missed = await booked();
      const res = await noShow(missed.id);
      expect(res.status).toBe(200);
      expect(res.body.data.manageToken).toBeUndefined();
      await noShow(missed.id);
      const drafts = await waiting(missed.conversationId);
      expect(drafts.map((d) => d.proposedReply)).toEqual(['Hi Cy, we missed you $& today.']);
      expect(google.emails).toHaveLength(0);
      expect((await approve(drafts[0].id)).body.data.delivered).toBe(true);
      expect(google.emails).toHaveLength(1);

      const cancelled = await booked();
      const cancel = () => request(app).post(`${pub}/manage/${cancelled.manageToken}/cancel`);
      expect((await cancel()).status).toBe(200);
      await cancel();
      expect((await waiting(cancelled.conversationId)).map((d) => d.proposedReply)).toEqual([
        'Hi Cy, another time?',
      ]);
      expect((await noShow(cancelled.id)).status).toBe(409);
      expect(google.emails).toHaveLength(1);
    });

    it('stops when bookings are switched off', async () => {
      await settings({ offerInReplies: false });
      expect(await ask('x@example.org')).toBeNull();
      await settings({ offerInReplies: true, enabled: false });
      expect(await ask('x@example.org')).toBeNull();
      expect((await request(app).get(`${pub}/${slug}`)).status).toBe(404);
    });
  });
});
