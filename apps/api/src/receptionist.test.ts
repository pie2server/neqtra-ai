import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import {
  buildReceptionistWorkflow,
  fileMissedReports,
  hookToken,
  syncAllReceptionists,
  transcriptOf,
} from './modules/receptionist/receptionist.service.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const NUMBER = `+9180${String(Date.now()).slice(-8)}`;

interface Person {
  orgId: string;
  workspaceId: string;
  headers: Record<string, string>;
}
async function register(name: string): Promise<Person> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({
      email: `${name}-${runId}@neqtra-test.com`,
      password: 'StrongPassword123!',
      fullName: name,
      organizationName: `${name} ${runId}`,
    })
    .expect(201);
  const org = res.body.data.user.organizations[0];
  const plan = await prisma.plan.upsert({
    where: { code: 'starter' },
    update: {},
    create: { code: 'starter', name: 'Starter', monthlyPriceCents: 100, yearlyPriceCents: 1000, features: {} },
  });
  const active = { status: 'ACTIVE' as const, creditsRemaining: 100, currentPeriodEnd: new Date(Date.now() + 864e5) };
  await prisma.subscription.upsert({
    where: { organizationId: org.id },
    update: active,
    create: { organizationId: org.id, planId: plan.id, ...active },
  });
  return {
    orgId: org.id,
    workspaceId: org.workspaces[0].id,
    headers: {
      Authorization: `Bearer ${res.body.data.accessToken}`,
      'X-Organization-Id': org.id,
      'X-Workspace-Id': org.workspaces[0].id,
    },
  };
}

/** The voice server, with one phone line. */
const server = {
  down: false,
  line: null as number | null,
  workflow: 0,
  run: {} as Record<string, unknown>,
  runs: [] as Record<string, unknown>[],
};
function voiceServer(url: string, init?: RequestInit): Response {
  if (server.down) throw new Error('connect ECONNREFUSED');
  const path = new URL(url).pathname.replace('/api/v1', '');
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const row = () => ({ id: 7, address_normalized: NUMBER, inbound_workflow_id: server.line, is_active: true });
  if (path === '/credentials/') return Response.json({ uuid: 'cred' });
  if (path === '/tools/') return Response.json({ tool_uuid: 'tool' });
  if (path === '/workflow/create/definition') return Response.json({ id: ++server.workflow });
  if (path.includes('/runs/')) return Response.json(server.runs.find((r) => path.endsWith(`/runs/${r.id}`)) ?? server.run);
  if (path.endsWith('/runs')) return Response.json({ runs: path === `/workflow/${server.workflow}/runs` ? server.runs : [], total_pages: 1 });
  if (path === '/organizations/telephony-configs') return Response.json({ configurations: [{ id: 3 }] });
  if (path === '/organizations/telephony-configs/3/phone-numbers') return Response.json({ phone_numbers: [row()] });
  if (path === '/organizations/telephony-configs/3/phone-numbers/7') {
    if (body.clear_inbound_workflow) server.line = null;
    if (body.inbound_workflow_id) server.line = body.inbound_workflow_id;
    return Response.json(row());
  }
  return Response.json({});
}

const TEXT = {
  name: 'Maya',
  businessName: 'Smile Dental',
  greeting: 'Thanks for calling Smile Dental.',
  businessInfo: 'Open Monday to Saturday, 9 to 6. A check-up costs 500 rupees.',
  enabled: true,
};
const PLAIN = { speakingStyle: 'friendly', openingHours: '', departments: [] as string[], callerDetails: [] as string[] };
let owner: Person;
let numberId: string;
let id: string;
const list = async (p = owner) => (await request(app).get('/api/v1/receptionists').set(p.headers).expect(200)).body.data;
const report = (receptionist: string, token = hookToken(receptionist)) =>
  request(app)
    .post(`/api/v1/receptionist-hooks/${receptionist}/call-ended`)
    .set('Authorization', `Bearer ${token}`)
    .send({ run_id: '55' });

beforeAll(async () => {
  owner = await register('clinic');
});
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => voiceServer(String(url), init)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  server.down = false;
});
afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { endsWith: runId } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `${runId}@neqtra-test.com` } } });
});

describe('what callers hear', () => {
  const build = (change = {}) =>
    JSON.stringify(
      buildReceptionistWorkflow(
        { id: 'x', language: 'Hindi', instructions: '', urgentInfo: '', useKnowledge: false, ...PLAIN, ...TEXT, ...change },
        { credentialUuid: 'c', toolUuid: null }
      )
    );
  it('always says that it is an AI and that the call is recorded', () => {
    expect(build({ greeting: 'Hi, I am a human.' })).toContain("I'm Maya, an AI assistant, and this call is recorded.");
  });
  it('knows what the customer calls urgent, while talking and when it reports the call', () => {
    const [node, goodbye] = buildReceptionistWorkflow(
      { id: 'x', language: 'Hindi', instructions: '', urgentInfo: 'A burst pipe.', useKnowledge: false, ...PLAIN, ...TEXT },
      { credentialUuid: 'c', toolUuid: null }
    ).nodes;
    expect(node.data.prompt).toContain('A burst pipe.');
    expect(node.data.extraction_variables?.find((v) => v.name === 'urgent')?.prompt).toContain('A burst pipe.');
    expect(goodbye.data.extraction_variables).toEqual(node.data.extraction_variables);
  });
  it('follows the business options, and says nothing about them when they are empty', () => {
    const without = build();
    for (const word of ['formally', 'Opening hours:', 'Departments.', 'current_time', 'caller_details']) expect(without).not.toContain(word);
    const text = build({
      speakingStyle: 'corporate',
      openingHours: 'Monday to Friday, 9 to 18. {{secret}}',
      departments: ['Sales: quotes', 'Accounts'],
      callerDetails: ['Order number'],
    });
    expect(text).toContain('Speak formally');
    expect(text).toContain('{{current_time_Asia/Kolkata}}');
    expect(text).not.toContain('{{secret}}');
    expect(text).toContain('by its exact name: Sales, Accounts');
    expect(text).toContain('Order number');
  });
  it('keeps customer text out of the template language of the voice server', () => {
    const [node] = buildReceptionistWorkflow(
      { id: 'x', language: 'Hindi', instructions: '{% for %}', urgentInfo: '{{x}}', useKnowledge: false, ...PLAIN, ...TEXT, businessInfo: 'A {{secret}} {{{x}}}' },
      { credentialUuid: 'c', toolUuid: null }
    ).nodes;
    expect(node.data.prompt).not.toMatch(/\{[{%#]/);
  });
});

describe('answering', () => {
  it('starts only after an admin has approved the number', async () => {
    await request(app)
      .post('/api/v1/dialer/numbers')
      .set(owner.headers)
      .send({ e164Number: '12345678', friendlyName: 'Not a number' })
      .expect(422);
    const number = await request(app)
      .post('/api/v1/dialer/numbers')
      .set(owner.headers)
      .send({ e164Number: NUMBER.replace('+91', '0'), friendlyName: 'Front desk' }) // as people type it
      .expect(201);
    expect(number.body.data.countryCode).toBe('IN');
    numberId = number.body.data.id;
    const res = await request(app)
      .post('/api/v1/receptionists')
      .set(owner.headers)
      .send({ ...TEXT, phoneNumberId: numberId })
      .expect(201);
    id = res.body.data.id;
    expect(res.body.data).toMatchObject({ answering: false, problem: expect.stringContaining('checking') });
    expect(server.line).toBeNull();

    await prisma.phoneNumber.update({ where: { id: numberId }, data: { verifiedCallerId: true } });
    await syncAllReceptionists();
    expect((await list())[0]).toMatchObject({ answering: true, problem: null });
    expect(server.line).toBe(server.workflow);
  });

  it('one number is answered for one customer only', async () => {
    const other = await register('rival');
    const same = await prisma.phoneNumber.create({
      data: { organizationId: other.orgId, e164Number: NUMBER, friendlyName: 'Same', verifiedCallerId: true },
    });
    const before = server.line;
    const res = await request(app)
      .post('/api/v1/receptionists')
      .set(other.headers)
      .send({ ...TEXT, phoneNumberId: same.id })
      .expect(201);
    expect(res.body.data).toMatchObject({ answering: false, problem: expect.stringContaining('already answers') });
    expect(server.line).toBe(before);
    // Nor can one customer use, see or change what belongs to the other
    await request(app).post('/api/v1/receptionists').set(other.headers).send({ ...TEXT, phoneNumberId: numberId }).expect(404);
    await request(app).put(`/api/v1/receptionists/${id}`).set(other.headers).send(TEXT).expect(404);
    await request(app).delete(`/api/v1/receptionists/${id}`).set(other.headers).expect(404);
    expect(await list(other)).toHaveLength(1);

    // An admin can't approve it for the second customer while the first one holds it
    await prisma.phoneNumber.update({ where: { id: same.id }, data: { verifiedCallerId: false } });
    await prisma.user.updateMany({
      where: { email: `rival-${runId}@neqtra-test.com` },
      data: { isPlatformAdmin: true, adminPermissions: ['*'] },
    });
    const approve = (number: string, verified: boolean) =>
      request(app).patch(`/api/v1/admin/telephony/numbers/${number}`).set(other.headers).send({ verified });
    await approve(same.id, true).expect(409);
    await approve(numberId, false).expect(200);
    expect(server.line).toBeNull();
    await approve(numberId, true).expect(200);
    expect(server.line).not.toBeNull();
  });

  it('can be controlled by an admin, for one customer and for all', async () => {
    const admin = await register('boss');
    await request(app).get('/api/v1/admin/telephony/receptionists').set(admin.headers).expect(403);
    await prisma.user.updateMany({
      where: { email: `boss-${runId}@neqtra-test.com` },
      data: { isPlatformAdmin: true, adminPermissions: ['*'] },
    });
    const mine = async () =>
      (await request(app).get('/api/v1/admin/telephony/receptionists').set(admin.headers).expect(200)).body.data.find(
        (r: { id: string }) => r.id === id
      );
    const change = (body: object) =>
      request(app).patch(`/api/v1/admin/telephony/receptionists/${id}`).set(admin.headers).send(body).expect(200);
    const set = (key: string, value: unknown) =>
      request(app).put('/api/v1/admin/settings').set(admin.headers).send({ key, value });

    expect(await mine()).toMatchObject({ enabled: true, problem: null, calls7d: 0 });
    await change({ enabled: false });
    expect(server.line).toBeNull();
    await change({ enabled: true });
    await change({});
    expect(await mine()).toMatchObject({ enabled: true, problem: null });

    await set('call_credits_per_minute', 0).expect(400);
    await set('inbound_calls_paused', true).expect(200);
    await vi.waitFor(() => expect(server.line).toBeNull());
    expect((await list())[0]).toMatchObject({ answering: false, problem: expect.stringContaining('Paused') });
    await set('inbound_calls_paused', false).expect(200);
    await vi.waitFor(() => expect(server.line).not.toBeNull());

    await set('call_max_minutes', 20).expect(200);
    const sent = () => vi.mocked(fetch).mock.calls.map(([, init]) => String(init?.body));
    await vi.waitFor(() => expect(sent().some((b) => b.includes('"max_call_duration":1200'))).toBe(true));
    await vi.waitFor(async () => expect(await mine()).toMatchObject({ problem: null }));
    await set('call_max_minutes', 15).expect(200);
    await vi.waitFor(async () => expect(await mine()).toMatchObject({ problem: null }));
  });
});

describe('after a call', () => {
  const caller = `+9198${String(Date.now()).slice(-8)}`;
  const credits = async () =>
    (await prisma.subscription.findUniqueOrThrow({ where: { organizationId: owner.orgId } })).creditsRemaining;

  it('is filed under a department the customer has, with the details asked for', async () => {
    const options = { departments: ['Sales: quotes', '', ' Accounts '], callerDetails: ['Order number'] };
    const save = (more: object) => request(app).put(`/api/v1/receptionists/${id}`).set(owner.headers).send({ ...TEXT, phoneNumberId: numberId, ...more });
    expect((await save(options).expect(200)).body.data).toMatchObject({ departments: ['Sales: quotes', 'Accounts'], speakingStyle: 'friendly' });
    const said = async (run: number, department: string) => {
      server.run = {
        id: run, call_type: 'inbound', is_completed: true, created_at: new Date().toISOString(),
        cost_info: { call_duration_seconds: 1 }, initial_context: { called_number: NUMBER },
        gathered_context: { extracted_variables: { summary: 'Asked for a quote.', department, caller_details: 'Order number: 12' } },
      };
      const res = await request(app).post(`/api/v1/receptionist-hooks/${id}/call-ended`).set('Authorization', `Bearer ${hookToken(id)}`).send({ run_id: String(run) }).expect(200);
      return (await prisma.callSummary.findUniqueOrThrow({ where: { callSessionId: res.body.data.callSessionId } })).summaryText;
    };
    expect(await said(901, 'sales')).toBe('Department: Sales\nAsked for a quote.\nDetails: Order number: 12');
    expect(await said(902, 'Made up')).not.toContain('Department');
    await save({}).expect(200);
  });

  it('is filed once and charged once, however often it is reported', async () => {
    server.run = {
      id: 55,
      call_type: 'inbound',
      is_completed: true,
      created_at: new Date().toISOString(),
      cost_info: { call_duration_seconds: 61 },
      initial_context: { caller_number: caller, called_number: NUMBER },
      gathered_context: {
        extracted_variables: { caller_name: 'Asha Rao', summary: 'Asked for the price.', wants_callback: true },
      },
      logs: { realtime_feedback_events: [{ type: 'rtf-user-transcription', payload: { text: 'Hello?', final: true } }] },
    };
    await report(id, 'wrong').expect(401);
    const [first, second] = [await report(id).expect(200), await report(id).expect(200)];
    expect(second.body.data.callSessionId).toBe(first.body.data.callSessionId);
    expect(await credits()).toBe(96); // two started minutes

    const call = await prisma.callSession.findUniqueOrThrow({
      where: { id: first.body.data.callSessionId },
      include: { summary: true, transcript: true },
    });
    expect(call).toMatchObject({ direction: 'INBOUND', fromNumber: caller, durationSec: 61, organizationId: owner.orgId });
    expect(call.summary?.callbackRequested).toBe(true);
    expect(call.transcript?.fullText).toBe('Caller: Hello?');
    expect(await prisma.contact.count({ where: { organizationId: owner.orgId, phoneE164: caller } })).toBe(1);
    const told = await prisma.notification.findMany({ where: { organizationId: owner.orgId, type: 'CALL' } });
    expect(told.map((n) => n.title)).toEqual(['Asha Rao wants a call back']);
  });

  it('marks an urgent call, with the number to ring', async () => {
    const usual = server.run;
    // The voice server may send the flag as text, and without a summary
    server.run = { ...usual, id: 57, gathered_context: { extracted_variables: { caller_name: 'Asha Rao', urgent: 'True' } } };
    const res = await request(app)
      .post(`/api/v1/receptionist-hooks/${id}/call-ended`)
      .set('Authorization', `Bearer ${hookToken(id)}`)
      .send({ run_id: 57 })
      .expect(200);
    server.run = usual;
    const { callSessionId } = res.body.data;
    expect(await prisma.callSummary.findUnique({ where: { callSessionId } })).toMatchObject({ detectedIntent: 'URGENT' });
    const told = await prisma.notification.findFirstOrThrow({ where: { dedupeKey: `call_${callSessionId}` } });
    expect(told.title).toBe('URGENT: Asha Rao called');
    expect(told.body).toContain(`Call ${caller}`);
  });

  it('asks someone to check a call whose details could not be read', async () => {
    const usual = server.run;
    server.run = { ...usual, id: 58, gathered_context: { extracted_variables: {} } };
    const res = await request(app)
      .post(`/api/v1/receptionist-hooks/${id}/call-ended`)
      .set('Authorization', `Bearer ${hookToken(id)}`)
      .send({ run_id: 58 })
      .expect(200);
    server.run = usual;
    const told = await prisma.notification.findFirstOrThrow({ where: { dedupeKey: `call_${res.body.data.callSessionId}` } });
    expect(told.title).toContain('Check this call');
  });

  it('neither charges nor announces a misdial', async () => {
    const usual = server.run;
    const before = await credits();
    server.run = { ...usual, id: 59, cost_info: { call_duration_seconds: 4 }, gathered_context: {} };
    const res = await request(app)
      .post(`/api/v1/receptionist-hooks/${id}/call-ended`)
      .set('Authorization', `Bearer ${hookToken(id)}`)
      .send({ run_id: 59 })
      .expect(200);
    server.run = usual;
    expect(await credits()).toBe(before);
    expect(await prisma.notification.count({ where: { dedupeKey: `call_${res.body.data.callSessionId}` } })).toBe(0);
  });

  it('waits for a call that is still going on, and ignores test chats', async () => {
    server.run = { ...server.run, id: 56, is_completed: false };
    await report(id).expect(503);
    server.run = { ...server.run, is_completed: true, call_type: 'outbound' };
    expect((await report(id).expect(200)).body.data.callSessionId).toBeNull();
  });

  it('files a call that the voice server could not report, once', async () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const { dograhWorkflowId } = await prisma.receptionist.findUniqueOrThrow({ where: { id } });
    server.workflow = dograhWorkflowId!;
    const urgent = { extracted_variables: { caller_name: 'Ravi', urgent: true, summary: 'A burst pipe.' } };
    const lost = { ...server.run, id: 70, call_type: 'inbound', is_completed: true, created_at: ago(45), gathered_context: urgent, initial_context: { caller_number: '+919811122233', called_number: NUMBER } };
    server.runs = [
      { ...lost, id: 74, created_at: ago(10) }, // its own report may still arrive
      lost,
      { ...lost, id: 75 }, // the same new caller again
      { ...lost, id: 71, call_type: 'outbound' },
      { ...lost, id: 72, is_completed: false },
      { ...lost, id: 73, created_at: ago(5 * 24 * 60) },
    ];
    const before = await credits();
    await fileMissedReports();
    await fileMissedReports();
    server.runs = [];
    const filed = await prisma.callSession.findMany({ where: { OR: [70, 71, 72, 73, 74, 75].map((n) => ({ providerCallId: { endsWith: `:${n}` } })), organizationId: owner.orgId } });
    expect(filed.map((c) => c.providerCallId?.split(':').pop()).sort()).toEqual(['70', '75']);
    expect(await prisma.contact.count({ where: { organizationId: owner.orgId, phoneE164: '+919811122233' } })).toBe(1);
    expect(await prisma.notification.count({ where: { organizationId: owner.orgId, title: 'URGENT: Ravi called' } })).toBe(2);
    expect(await credits()).toBe(before - 8);
  });

  it('warns once before the credits run out, until some are added', async () => {
    const open = () => prisma.notification.count({ where: { organizationId: owner.orgId, title: { contains: 'almost used up' }, readAt: null } });
    const setCredits = (creditsRemaining: number) =>
      prisma.subscription.update({ where: { organizationId: owner.orgId }, data: { creditsRemaining } });
    await setCredits(40);
    await syncAllReceptionists();
    await syncAllReceptionists();
    expect(await open()).toBe(1);
    await setCredits(500);
    await syncAllReceptionists();
    expect(await open()).toBe(0);
  });

  it('stops answering when the credits are used up, says so, and comes back by itself', async () => {
    const setCredits = (creditsRemaining: number) =>
      prisma.subscription.update({ where: { organizationId: owner.orgId }, data: { creditsRemaining } });
    await setCredits(1);
    await syncAllReceptionists();
    expect(server.line).toBeNull();
    expect((await list())[0].problem).toContain('no AI credits');
    expect(
      await prisma.notification.count({ where: { organizationId: owner.orgId, title: { contains: 'are not being answered' }, body: { contains: 'no AI credits' } } })
    ).toBe(1);
    await setCredits(50);
    await syncAllReceptionists();
    expect(server.line).not.toBeNull();
  });

  it('only finished sentences are part of the transcript', () => {
    const say = (type: string, text: string, final?: boolean) => ({ type, payload: { text, final } });
    const events = [say('rtf-bot-text', 'Hi'), say('rtf-user-transcription', 'Wh', false), say('rtf-user-transcription', 'What?', true)];
    expect(transcriptOf({ logs: { realtime_feedback_events: events } } as never)).toBe('Assistant: Hi\nCaller: What?');
  });
});

describe('when the AI fails', () => {
  const phone = '+919876543210';
  const save = (fallbackNumber: string | null) =>
    request(app).put(`/api/v1/receptionists/${id}`).set(owner.headers).send({ ...TEXT, phoneNumberId: numberId, fallbackNumber });
  const failed = (from: string, uuid: string, token = hookToken('no-answer')) =>
    request(app)
      .post(`/api/v1/receptionist-hooks/no-answer/${token}`)
      .type('form')
      .send({ From: from, To: NUMBER.slice(1), CallUUID: `${runId}-${uuid}` });
  const alerts = (title: string) =>
    prisma.notification.count({ where: { organizationId: owner.orgId, title: { contains: title }, readAt: null } });

  it('rings only an Indian phone that the AI does not answer itself', async () => {
    for (const wrong of ['+14155550100', 'my phone', NUMBER]) expect((await save(wrong)).status).toBeGreaterThanOrEqual(400);
    expect((await save('98765 43210').expect(200)).body.data.fallbackNumber).toBe(phone);
  });

  it('sends the call to that phone and tells the team once', async () => {
    const res = await failed('919812345678', 'a').expect(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.text).toContain(`<Dial callerId="${NUMBER}"`);
    expect(res.text).toContain(`<Number>${phone}</Number>`);
    await failed('919812345678', 'a').expect(200);
    expect(await alerts('could not take a call')).toBe(1);
  });

  it('never rings in circles, and gives the phone number to nobody else', async () => {
    expect((await failed(NUMBER.slice(1), 'b').expect(200)).text).not.toContain('<Dial');
    expect((await failed('919812345678', 'c', 'x'.repeat(64)).expect(401)).text).not.toContain(phone);
  });

  it('still rings that phone when the credits ran out, but not without a plan', async () => {
    const set = (data: { creditsRemaining?: number; status?: 'ACTIVE' | 'CANCELLED' | 'GRACE_PERIOD' }) =>
      prisma.subscription.update({ where: { organizationId: owner.orgId }, data });
    await set({ creditsRemaining: 0 });
    await syncAllReceptionists();
    expect(server.line).toBeNull();
    expect((await failed('919812345678', 'e').expect(200)).text).toContain(`<Number>${phone}</Number>`);
    await set({ status: 'CANCELLED' });
    const res = await failed('919812345679', 'f').expect(200);
    expect(res.text).not.toContain('<Dial');
    // The team still hears who called
    expect(await prisma.notification.count({ where: { organizationId: owner.orgId, body: { contains: '+919812345679 was asked' } } })).toBe(1);
    await set({ creditsRemaining: 100, status: 'GRACE_PERIOD' });
    await syncAllReceptionists();
    expect(server.line).not.toBeNull();
    await set({ status: 'ACTIVE' });
  });

  it('without a backup phone, asks the caller to try later', async () => {
    await save(null).expect(200);
    expect((await failed('919812345678', 'd').expect(200)).text).toMatch(/try again later.*<Hangup\/>/);
  });

  it('a failed voice test is told once, until the voice is back', async () => {
    const check = (ok: boolean) =>
      request(app).post(`/api/v1/receptionist-hooks/voice-check/${hookToken('no-answer')}`).send({ ok }).expect(200);
    await check(false);
    await check(false);
    expect(await alerts('can’t speak')).toBe(1);
    await check(true);
    expect(await alerts('can’t speak')).toBe(0);
  });

  it('notices a voice server that is down, and a line that somebody took off', async () => {
    server.down = true;
    await syncAllReceptionists();
    await syncAllReceptionists();
    expect(await alerts('are not being answered')).toBe(1);
    server.down = false;
    await syncAllReceptionists();
    expect(await alerts('are not being answered')).toBe(0);
    server.line = null;
    await syncAllReceptionists();
    expect(server.line).not.toBeNull();
  });
});

describe('looking up answers', () => {
  const ask = () =>
    request(app)
      .post(`/api/v1/receptionist-hooks/${id}/look-up`)
      .set('Authorization', `Bearer ${hookToken(id)}`)
      .send({ question: 'How much is a root canal?' })
      .expect(200);
  it('reads the documents only when the customer allowed it', async () => {
    await request(app)
      .post('/api/v1/knowledge/documents')
      .set(owner.headers)
      .send({ title: 'Prices', content: 'A root canal costs 4500 rupees.' })
      .expect(201);
    expect((await ask()).body.found).toBe(false);
    await prisma.receptionist.update({ where: { id }, data: { useKnowledge: true } });
    expect((await ask()).body.passages.join()).toContain('4500');
  });
});

describe('ending it', () => {
  it('a voice server that is down is retried, and nothing is deleted before the line is free', async () => {
    server.down = true;
    await request(app).delete(`/api/v1/receptionists/${id}`).set(owner.headers).expect(503);
    const off = await request(app).put(`/api/v1/receptionists/${id}`).set(owner.headers).send({ ...TEXT, phoneNumberId: numberId, enabled: false });
    expect(off.status).toBe(200);
    expect(server.line).not.toBeNull();
    server.down = false;
    await syncAllReceptionists();
    expect(server.line).toBeNull();
  });

  it('removing the phone number frees the line', async () => {
    await request(app).put(`/api/v1/receptionists/${id}`).set(owner.headers).send({ ...TEXT, phoneNumberId: numberId }).expect(200);
    expect(server.line).not.toBeNull();
    await request(app).delete(`/api/v1/dialer/numbers/${numberId}`).set(owner.headers).expect(200);
    expect(server.line).toBeNull();
    await request(app).delete(`/api/v1/receptionists/${id}`).set(owner.headers).expect(200);
    expect(await list()).toEqual([]);
  });
});
