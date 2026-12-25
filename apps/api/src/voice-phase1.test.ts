import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { OrganizationRole, ROLE_PERMISSIONS } from '@neqtra/types';
import { createApp } from './app.js';
import { evaluateSendGuards } from './modules/messaging/outbox.service.js';
import { canApproveCampaign } from './modules/voice/campaign-approval.js';
import { voiceOutboundBlockReason } from './lib/voice-guard.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdUserEmails: string[] = [];

async function register(label: string) {
  const email = `voice-p1-${label}-${runId}@neqtra-test.com`;
  createdUserEmails.push(email);
  const r = await request(app).post('/api/v1/auth/register').send({
    email,
    password: 'StrongPassword123!',
    fullName: `Voice ${label}`,
    organizationName: `Voice P1 ${label} ${runId}`,
  });
  expect(r.status).toBe(201);
  const org = r.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  return { token: r.body.data.accessToken as string, orgId: org.id as string, wsId: org.workspaces[0].id as string };
}

describe('Voice AI phase 1: phone-only contacts, send guard, permissions, defaults', () => {
  let A: Awaited<ReturnType<typeof register>>;
  let B: Awaited<ReturnType<typeof register>>;
  const as = (t: typeof A) => (r: request.Test) =>
    r.set('Authorization', `Bearer ${t.token}`).set('X-Organization-Id', t.orgId).set('X-Workspace-Id', t.wsId);

  beforeAll(async () => {
    A = await register('a');
    B = await register('b');
  });

  afterAll(async () => {
    for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    for (const email of createdUserEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  it('creates a phone-only contact with a normalized number, and requires email or phone', async () => {
    const ok = await as(A)(request(app).post('/api/v1/contacts')).send({ firstName: 'Asha', phone: '098765 43210' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.email).toBeNull();
    expect(ok.body.data.phoneE164).toBe('+919876543210');

    const second = await as(A)(request(app).post('/api/v1/contacts')).send({ firstName: 'Ravi', phone: '+91 91234 56789' });
    expect(second.status).toBe(201); // several phone-only contacts may share the NULL email

    const neither = await as(A)(request(app).post('/api/v1/contacts')).send({ firstName: 'Nobody' });
    expect(neither.status).toBe(400);

    const clear = await as(A)(request(app).patch(`/api/v1/contacts/${ok.body.data.id}`)).send({ phone: null });
    expect(clear.status).toBe(400); // would leave neither email nor phone
  });

  it('still enforces email uniqueness within a workspace', async () => {
    const email = `dup-${runId}@neqtra-test.com`;
    expect((await as(A)(request(app).post('/api/v1/contacts')).send({ firstName: 'D', email })).status).toBe(201);
    expect((await as(A)(request(app).post('/api/v1/contacts')).send({ firstName: 'D2', email })).status).toBe(409);
  });

  it('creates a phone-only lead, reusing the contact by normalized phone; duplicates survive null emails', async () => {
    const first = await as(A)(request(app).post('/api/v1/leads')).send({ firstName: 'Meera', phone: '9988776655' });
    expect(first.status).toBe(201);
    const again = await as(A)(request(app).post('/api/v1/leads')).send({ firstName: 'Meera', phone: '+91-99887-76655' });
    expect(again.status).toBe(201);
    const leads = await prisma.lead.findMany({ where: { id: { in: [first.body.data.id, again.body.data.id] } } });
    expect(new Set(leads.map((l) => l.contactId)).size).toBe(1);

    expect((await as(A)(request(app).post('/api/v1/leads')).send({ firstName: 'X' })).status).toBe(400);
    expect((await as(A)(request(app).get('/api/v1/leads/duplicates'))).status).toBe(200);
  });

  it('never matches a phone across workspaces or orgs', async () => {
    const r = await as(B)(request(app).post('/api/v1/leads')).send({ firstName: 'Other', phone: '9988776655' });
    expect(r.status).toBe(201);
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: r.body.data.id }, include: { contact: true } });
    expect(lead.contact.organizationId).toBe(B.orgId);
    expect(await prisma.contact.count({ where: { organizationId: A.orgId, id: lead.contactId } })).toBe(0);
  });

  it('blocks email sends to a contact without email on every source, before any provider call', async () => {
    const contact = { id: 'c', workspaceId: A.wsId, optedOut: false, deletedAt: null, email: null };
    for (const source of ['MANUAL', 'AI_AUTONOMOUS', 'APPROVAL', 'EXTERNAL_API', 'SEQUENCE'] as const) {
      expect(await evaluateSendGuards(prisma, { source, channel: 'email', contact })).toBe('BLOCKED_NO_EMAIL');
    }
    expect(await evaluateSendGuards(prisma, { source: 'MANUAL', channel: 'email', contact: { ...contact, email: 'a@b.co' } })).toBeNull();
    // opt-out still wins over the missing address
    expect(await evaluateSendGuards(prisma, { source: 'MANUAL', channel: 'email', contact: { ...contact, optedOut: true } })).toBe('BLOCKED_OPTED_OUT');
  });

  it('grants voice permissions by role, and campaign approval is never a role permission', () => {
    const has = (role: OrganizationRole, p: string) => (ROLE_PERMISSIONS[role] as string[]).includes(p);
    expect(has(OrganizationRole.ORG_OWNER, 'voice:settings:manage')).toBe(true);
    expect(has(OrganizationRole.AGENCY_ADMIN, 'voice:campaigns:write')).toBe(true);
    expect(has(OrganizationRole.SALES_MANAGER, 'voice:calls:control')).toBe(true);
    expect(has(OrganizationRole.SALES_MANAGER, 'voice:numbers:manage')).toBe(false);
    expect(has(OrganizationRole.SALES_REP, 'voice:read')).toBe(true);
    expect(has(OrganizationRole.SALES_REP, 'voice:calls:control')).toBe(false);
    expect(ROLE_PERMISSIONS[OrganizationRole.VIEWER].some((p) => p.startsWith('voice:'))).toBe(false);
    for (const perms of Object.values(ROLE_PERMISSIONS)) expect(perms.some((p) => p.includes('approve') && p.startsWith('voice:'))).toBe(false);
  });

  it('allows campaign approval only for the owner or an explicitly granted member, never self or impersonated', () => {
    const base = { userId: 'u2', createdById: 'u1', impersonating: false, voiceCampaignApprover: false };
    expect(canApproveCampaign({ ...base, role: 'ORG_OWNER' })).toBe(true);
    expect(canApproveCampaign({ ...base, role: 'AGENCY_ADMIN' })).toBe(false);
    expect(canApproveCampaign({ ...base, role: 'AGENCY_ADMIN', voiceCampaignApprover: true })).toBe(true);
    expect(canApproveCampaign({ ...base, role: 'ORG_OWNER', userId: 'u1' })).toBe(false);
    expect(canApproveCampaign({ ...base, role: 'ORG_OWNER', impersonating: true })).toBe(false);
  });

  it('defaults outbound and recording off everywhere', async () => {
    expect(voiceOutboundBlockReason({})).not.toBeNull();
    expect(voiceOutboundBlockReason({ VOICE_OUTBOUND_ENABLED: '1' })).not.toBeNull();
    expect(voiceOutboundBlockReason({ VOICE_OUTBOUND_ENABLED: 'true' })).toBeNull();

    const settings = await prisma.voiceOrgSettings.create({ data: { organizationId: A.orgId } });
    expect(settings).toMatchObject({ outboundEnabled: false, recordingEnabled: false, recordingRetentionDays: 30 });

    const member = await prisma.organizationMember.findFirstOrThrow({ where: { organizationId: A.orgId } });
    expect(member.voiceCampaignApprover).toBe(false);

    const agent = await prisma.aIAgent.create({
      data: { organizationId: A.orgId, workspaceId: A.wsId, name: `Voice ${runId}`, type: 'CUSTOMER_SUPPORT' },
    });
    const profile = await prisma.voiceAgentProfile.create({
      data: {
        organizationId: A.orgId,
        workspaceId: A.wsId,
        agentId: agent.id,
        voiceProvider: 'mock',
        voiceId: 'mock',
        sttProvider: 'mock',
        disclosureText: 'This is an automated assistant.',
      },
    });
    expect(profile).toMatchObject({ inboundEnabled: false, outboundAllowed: false, recordingEnabled: false, sttLanguage: 'en-IN' });
  });
});
