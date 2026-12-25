import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

/** D2: invitations can be accepted, by a new or an existing account, into exactly the inviting org. */
const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PW = 'Invite-Flow-Phrase-77';
const emails: string[] = [];
const orgIds: string[] = [];
let inviteTestPlanId = '';
const mail = (label: string) => {
  const e = `inv-${label}-${runId}@neqtra-test.com`;
  emails.push(e);
  return e;
};

type Session = { token: string; orgId: string; wsId: string; userId: string };
async function owner(label: string): Promise<Session> {
  const r = await request(app).post('/api/v1/auth/register').send({ email: mail(label), password: PW, fullName: `Inv ${label}`, organizationName: `Inv ${label} ${runId}` });
  expect(r.status).toBe(201);
  const org = r.body.data.user.organizations[0];
  orgIds.push(org.id);
  const testPlan = await prisma.plan.upsert({
    where: { code: `inv-test-${runId}` },
    create: {
      code: `inv-test-${runId}`,
      name: 'Invite Test',
      monthlyPriceCents: 0,
      yearlyPriceCents: 0,
      maxUsers: 500,
      maxWorkspaces: 100,
      maxAgents: 250,
      maxActiveWorkflows: 500,
      monthlyExecutions: 100000,
      monthlyAiCredits: 100000,
      features: {},
      isActive: false,
    },
    update: { maxUsers: 500 },
  });
  inviteTestPlanId = testPlan.id;
  await prisma.subscription.updateMany({ where: { organizationId: org.id }, data: { planId: testPlan.id } });
  return { token: r.body.data.accessToken, orgId: org.id, wsId: org.workspaces[0].id, userId: r.body.data.user.id };
}
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}`, 'X-Organization-Id': s.orgId });
async function invite(s: Session, email: string, role = 'SALES_REP') {
  const r = await request(app).post('/api/v1/team/invitations').set(as(s)).send({ email, role });
  expect(r.status).toBe(201);
  return r;
}

let A: Session;
let B: Session;
beforeAll(async () => {
  A = await owner('a');
  B = await owner('b');
});
afterAll(async () => {
  for (const id of orgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of emails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  if (inviteTestPlanId) await prisma.plan.deleteMany({ where: { id: inviteTestPlanId } }).catch(() => {});
});

describe('D2 invitations', () => {
  it('never returns the token hash; the list shows pending invitations', async () => {
    const r = await invite(A, mail('hash'));
    expect(JSON.stringify(r.body)).not.toContain('tokenHash');
    expect(r.body.data.inviteToken).toMatch(/^[0-9a-f]{48}$/);
    const list = await request(app).get('/api/v1/team').set(as(A));
    expect(JSON.stringify(list.body)).not.toContain('tokenHash');
    expect(list.body.data.invitations.some((i: { email: string }) => i.email === r.body.data.invitation.email)).toBe(true);
  });

  it('preview names the org and role; an unknown token is 404', async () => {
    const email = mail('preview');
    const { body } = await invite(A, email, 'SALES_MANAGER');
    const p = await request(app).get(`/api/v1/team/invitations/preview?token=${body.data.inviteToken}`);
    expect(p.status).toBe(200);
    expect(p.body.data).toMatchObject({ email, role: 'SALES_MANAGER', organizationName: `Inv a ${runId}` });
    expect((await request(app).get(`/api/v1/team/invitations/preview?token=${'0'.repeat(48)}`)).status).toBe(404);
  });

  it('a new user registers from the invite into the inviting org only, with the invited role, once', async () => {
    const email = mail('new');
    const { body } = await invite(A, email, 'SALES_MANAGER');
    const token = body.data.inviteToken;
    const orgsBefore = await prisma.organization.count();

    const r = await request(app).post('/api/v1/auth/register').send({ email, password: PW, fullName: 'New Invitee', inviteToken: token });
    expect(r.status).toBe(201);
    expect(r.body.data.user.organizations).toHaveLength(1);
    expect(r.body.data.user.organizations[0]).toMatchObject({ id: A.orgId, role: 'SALES_MANAGER' });
    expect(await prisma.organization.count()).toBe(orgsBefore);
    expect((await prisma.teamInvitation.findFirstOrThrow({ where: { email } })).status).toBe('ACCEPTED');

    // Isolation: the new member works in A and is refused in B.
    const member = { Authorization: `Bearer ${r.body.data.accessToken}` };
    expect((await request(app).get('/api/v1/leads').set({ ...member, 'X-Organization-Id': A.orgId, 'X-Workspace-Id': A.wsId })).status).toBe(200);
    expect((await request(app).get('/api/v1/leads').set({ ...member, 'X-Organization-Id': B.orgId, 'X-Workspace-Id': B.wsId })).status).toBe(403);

    // Single use.
    const again = await request(app).post('/api/v1/auth/register').send({ email: mail('reuse'), password: PW, fullName: 'Reuse', inviteToken: token });
    expect(again.status).toBe(404);
  });

  it('a different email is refused and no account is created', async () => {
    const { body } = await invite(A, mail('target'));
    const other = mail('other');
    const r = await request(app).post('/api/v1/auth/register').send({ email: other, password: PW, fullName: 'Other', inviteToken: body.data.inviteToken });
    expect(r.status).toBe(403);
    expect(await prisma.user.count({ where: { email: other } })).toBe(0);
  });

  it('an existing account is told to sign in, and can accept while signed in', async () => {
    const existing = await owner('existing');
    const email = emails[emails.length - 1];
    const { body } = await invite(A, email, 'VIEWER');
    const r = await request(app).post('/api/v1/auth/register').send({ email, password: PW, fullName: 'Existing', inviteToken: body.data.inviteToken });
    expect(r.status).toBe(409);

    const acc = await request(app).post('/api/v1/team/invitations/accept').set('Authorization', `Bearer ${existing.token}`).send({ token: body.data.inviteToken });
    expect(acc.status).toBe(200);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${existing.token}`);
    const orgs = me.body.data.user.organizations.map((o: { id: string; role: string }) => [o.id, o.role]);
    expect(orgs).toEqual(expect.arrayContaining([[existing.orgId, 'ORG_OWNER'], [A.orgId, 'VIEWER']]));
  });

  it('an invitation whose inviter lost the right to invite is revoked and creates nothing', async () => {
    const manager = mail('manager');
    const { body: mInv } = await invite(A, manager, 'AGENCY_ADMIN');
    const mReg = await request(app).post('/api/v1/auth/register').send({ email: manager, password: PW, fullName: 'Manager', inviteToken: mInv.data.inviteToken });
    const mSession = { token: mReg.body.data.accessToken, orgId: A.orgId, wsId: A.wsId, userId: mReg.body.data.user.id };
    const invitee = mail('stale');
    const { body } = await invite(mSession, invitee);

    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId: A.orgId, userId: mSession.userId } }, data: { role: 'VIEWER' } });
    const r = await request(app).post('/api/v1/auth/register').send({ email: invitee, password: PW, fullName: 'Stale', inviteToken: body.data.inviteToken });
    expect(r.status).toBe(403);
    expect(await prisma.user.count({ where: { email: invitee } })).toBe(0);
    expect((await prisma.teamInvitation.findFirstOrThrow({ where: { email: invitee } })).status).toBe('REVOKED');
  });

  it('a revoked invitation cannot be used', async () => {
    const email = mail('revoked');
    const { body } = await invite(A, email);
    expect((await request(app).delete(`/api/v1/team/invitations/${body.data.invitation.id}`).set(as(A))).status).toBe(200);
    const r = await request(app).post('/api/v1/auth/register').send({ email, password: PW, fullName: 'Revoked', inviteToken: body.data.inviteToken });
    expect(r.status).toBe(404);
  });
});
