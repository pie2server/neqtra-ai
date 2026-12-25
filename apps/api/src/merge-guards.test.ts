import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import type { AsteriskAriAdapter } from './modules/dialer/asterisk-ari.adapter.js';
import { ByoSipTrunkAdapter } from './modules/dialer/telephony-provider.adapter.js';
import { DograhAdapter } from './modules/dialer/dograh.adapter.js';
import { processDueSequenceSteps } from './modules/workflows/sequence-runner.js';

afterEach(() => vi.unstubAllEnvs());

describe('the outbound voice kill switch covers the Smart Dialer', () => {
  const originateCall = vi.fn(async () => ({ id: 'ch-1' }));
  const fetchImpl = vi.fn(async () => Response.json({ ok: true }));
  const sip = new ByoSipTrunkAdapter({ originateCall } as unknown as AsteriskAriAdapter);
  const dograh = new DograhAdapter({ baseUrl: 'http://dograh.test', apiKey: 'k' }, fetchImpl as unknown as typeof fetch);
  const sipCall = () => sip.initiateCall({ fromNumber: '+1', toNumber: '+2', callSessionId: 'c', maxDurationSec: 60 });
  const aiCall = () => dograh.initiateCall({ workflow_id: 1, phone_number: '+2' });

  it.each(['', 'false', 'TRUE', '1'])('VOICE_OUTBOUND_ENABLED=%j places no call', async (value) => {
    vi.stubEnv('VOICE_OUTBOUND_ENABLED', value);
    await expect(sipCall()).rejects.toMatchObject({ code: 'VOICE_OUTBOUND_DISABLED' });
    await expect(aiCall()).rejects.toMatchObject({ code: 'VOICE_OUTBOUND_DISABLED' });
    expect(originateCall).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('"true" lets both through', async () => {
    vi.stubEnv('VOICE_OUTBOUND_ENABLED', 'true');
    await sipCall();
    await aiCall();
    expect(originateCall).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

it('gives out no browser phone login while outbound calls are off', async () => {
  vi.stubEnv('VOICE_OUTBOUND_ENABLED', 'false');
  const email = `softphone-${crypto.randomBytes(4).toString('hex')}@neqtra-test.com`;
  const app = createApp();
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: 'StrongPassword123!', fullName: 'Owner', organizationName: email });
  const { accessToken, user } = reg.body.data;
  const res = await request(app)
    .get('/api/v1/dialer/sip-credentials')
    .set('Authorization', `Bearer ${accessToken}`)
    .set('X-Organization-Id', user.organizations[0].id)
    .set('X-Workspace-Id', user.organizations[0].workspaces[0].id);
  expect(res.body.error?.code).toBe('VOICE_OUTBOUND_DISABLED');
  await prisma.organization.delete({ where: { id: user.organizations[0].id } });
  await prisma.user.delete({ where: { id: user.id } });
});

describe('sequences with a phone-only contact', () => {
  let orgId: string;
  let workspaceId: string;
  beforeAll(async () => {
    const slug = `merge-${crypto.randomBytes(4).toString('hex')}`;
    const org = await prisma.organization.create({ data: { name: slug, slug, workspaces: { create: { name: 'W', slug } } }, include: { workspaces: true } });
    orgId = org.id;
    workspaceId = org.workspaces[0].id;
  });
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: orgId } });
  });

  it.each([
    ['linkedin', { status: 'COMPLETED', stopReason: null }],
    ['email', { status: 'STOPPED', stopReason: 'NO_EMAIL' }],
  ])('%s step: somebody else\'s meeting without a guest email is not mistaken for theirs', async (channel, expected) => {
    const scope = { organizationId: orgId, workspaceId };
    const contact = await prisma.contact.create({ data: { ...scope, firstName: 'Phone', phone: '+15550100' } });
    const sequence = await prisma.workflowSequence.create({
      data: { ...scope, name: channel, status: 'ACTIVE', steps: { create: { stepOrder: 0, channel, bodyTemplate: 'Hi', delayDays: 0 } } },
    });
    const enrollment = await prisma.workflowEnrollment.create({
      data: { ...scope, sequenceId: sequence.id, contactId: contact.id, status: 'ACTIVE', enrolledAt: new Date(Date.now() - 60_000), nextRunAt: new Date(Date.now() - 1000) },
    });
    await prisma.meeting.create({
      data: { ...scope, title: 'Unrelated', startTime: new Date(), endTime: new Date(Date.now() + 60_000), timezone: 'UTC', status: 'CONFIRMED' },
    });
    await processDueSequenceSteps({ ...scope, actorUserId: null });
    expect(await prisma.workflowEnrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).toMatchObject(expected);
  });
});
