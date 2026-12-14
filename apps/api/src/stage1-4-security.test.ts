import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const createdWebhookIds: string[] = [];

async function registerOrg(label: string) {
  const email = `s14-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PASSWORD,
    fullName: `S14 ${label}`,
    organizationName: `S14 Org ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  createdOrgIds.push(org.id);
  return {
    userId: res.body.data.user.id as string,
    email,
    accessToken: res.body.data.accessToken as string,
    refreshToken: res.body.data.refreshToken as string,
    orgId: org.id as string,
    wsId: org.workspaces[0].id as string,
  };
}

describe('Stage 1.4 — Refresh Reuse, Razorpay Replay, Stale Invites & API Key Revocation', () => {
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let adminUser: Awaited<ReturnType<typeof registerOrg>>;
  let invitee: Awaited<ReturnType<typeof registerOrg>>;

  beforeAll(async () => {
    owner = await registerOrg('owner');
    adminUser = await registerOrg('admin');
    invitee = await registerOrg('invitee');
  });

  afterAll(async () => {
    for (const id of createdWebhookIds) {
      await prisma.billingWebhookEvent.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const orgId of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('prevents concurrent refresh races, revokes compromised token family on reuse, and preserves sibling sessions', async () => {
    const sessA = await request(app).post('/api/v1/auth/login').send({
      email: owner.email,
      password: PASSWORD,
    });
    expect(sessA.status).toBe(200);

    const sessB = await request(app).post('/api/v1/auth/login').send({
      email: owner.email,
      password: PASSWORD,
    });
    expect(sessB.status).toBe(200);

    // 1. Concurrent refresh with identical token: at most one succeeds
    const [r1, r2] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').send({ refreshToken: sessA.body.data.refreshToken }),
      request(app).post('/api/v1/auth/refresh').send({ refreshToken: sessA.body.data.refreshToken }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 401]);

    // 2. Child token minted during concurrency / reuse event is dead because family was revoked on collision
    const winner = r1.status === 200 ? r1.body.data : r2.body.data;
    const childAttempt = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: winner.refreshToken });
    expect(childAttempt.status).toBe(401);

    // 3. Sequential reuse detection also kills descendant tokens in its family
    const sessC = await request(app).post('/api/v1/auth/login').send({
      email: owner.email,
      password: PASSWORD,
    });
    const t1 = sessC.body.data.refreshToken as string;
    const rot1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: t1 });
    expect(rot1.status).toBe(200);
    const t2 = rot1.body.data.refreshToken as string;

    // Replay rotated t1 -> rejected & revokes t2's family
    const replayT1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: t1 });
    expect(replayT1.status).toBe(401);
    const useT2AfterReuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: t2 });
    expect(useT2AfterReuse.status).toBe(401);

    // 4. Separate device login family (sessB) remains valid
    const rotB = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: sessB.body.data.refreshToken });
    expect(rotB.status).toBe(200);
  });

  it('blocks Razorpay webhook replays even when unsigned x-razorpay-event-id headers change', async () => {
    const prevSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const secret = `rzp_stage14_${runId}`;
    process.env.RAZORPAY_WEBHOOK_SECRET = secret;

    try {
      const subBefore = await prisma.subscription.findUnique({ where: { organizationId: owner.orgId } });
      expect(subBefore).toBeTruthy();

      const rawPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_s14_${runId}`,
              amount: 4900,
              currency: 'USD',
              notes: { organizationId: owner.orgId, planCode: 'growth' },
            },
          },
        },
      });
      const sig = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');

      const res1 = await request(app)
        .post('/api/v1/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', sig)
        .set('x-razorpay-event-id', `hdr-1-${runId}`)
        .send(rawPayload);
      expect(res1.status).toBe(201);
      expect(res1.body.data.duplicate).toBe(false);
      createdWebhookIds.push(res1.body.data.eventId);

      // Replay exact signed body with rotated/forged header IDs
      const res2 = await request(app)
        .post('/api/v1/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', sig)
        .set('x-razorpay-event-id', `hdr-forged-${runId}`)
        .send(rawPayload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.duplicate).toBe(true);

      const res3 = await request(app)
        .post('/api/v1/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', sig)
        .send(rawPayload);
      expect(res3.status).toBe(200);
      expect(res3.body.data.duplicate).toBe(true);

      const txCount = await prisma.paymentTransaction.count({
        where: { externalPaymentId: `pay_s14_${runId}` },
      });
      expect(txCount).toBe(1);
    } finally {
      if (prevSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
      else process.env.RAZORPAY_WEBHOOK_SECRET = prevSecret;
    }
  });

  it('revokes/blocks stale invitations on inviter demotion or suspension and prevents concurrent double-accept', async () => {
    // Owner invites adminUser as AGENCY_ADMIN and adminUser accepts
    const invRes = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ email: adminUser.email, role: 'AGENCY_ADMIN' });
    expect(invRes.status).toBe(201);
    const adminInviteToken = invRes.body.data.inviteToken as string;

    const accAdmin = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${adminUser.accessToken}`)
      .send({ token: adminInviteToken });
    expect(accAdmin.status).toBe(200);
    const adminMemberId = accAdmin.body.data.member.id as string;

    // Now AGENCY_ADMIN creates an invitation for invitee as AGENCY_ADMIN
    const staleInvRes = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${adminUser.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ email: invitee.email, role: 'AGENCY_ADMIN' });
    expect(staleInvRes.status).toBe(201);
    const staleToken = staleInvRes.body.data.inviteToken as string;

    // Owner demotes adminUser to VIEWER -> stale invitation must be revoked/blocked
    const demote = await request(app)
      .patch(`/api/v1/team/members/${adminMemberId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ role: 'VIEWER' });
    expect(demote.status).toBe(200);

    const accStale = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${invitee.accessToken}`)
      .send({ token: staleToken });
    expect([403, 404]).toContain(accStale.status);

    // Defense-in-depth: even if an unrevoked PENDING invite exists while inviter lost membership/active status, accept rejects 403 & revokes
    const bypassRaw = `bypass-${runId}-tok`;
    const bypassInv = await prisma.teamInvitation.create({
      data: {
        organizationId: owner.orgId,
        email: invitee.email,
        role: 'AGENCY_ADMIN',
        tokenHash: crypto.createHash('sha256').update(bypassRaw).digest('hex'),
        invitedById: adminUser.userId,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const accBypass = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${invitee.accessToken}`)
      .send({ token: bypassRaw });
    expect(accBypass.status).toBe(403);
    const revCheck = await prisma.teamInvitation.findUnique({ where: { id: bypassInv.id } });
    expect(revCheck?.status).toBe('REVOKED');

    // Owner issues fresh valid invite -> suspended org blocks accept, active org allows single-winner concurrent accept
    const freshInv = await request(app)
      .post('/api/v1/team/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ email: invitee.email, role: 'SALES_REP' });
    expect(freshInv.status).toBe(201);
    const freshToken = freshInv.body.data.inviteToken as string;

    await prisma.organization.update({ where: { id: owner.orgId }, data: { status: 'SUSPENDED' } });
    const suspAcc = await request(app)
      .post('/api/v1/team/invitations/accept')
      .set('Authorization', `Bearer ${invitee.accessToken}`)
      .send({ token: freshToken });
    expect(suspAcc.status).toBe(403);
    await prisma.organization.update({ where: { id: owner.orgId }, data: { status: 'ACTIVE' } });

    const [a1, a2] = await Promise.all([
      request(app)
        .post('/api/v1/team/invitations/accept')
        .set('Authorization', `Bearer ${invitee.accessToken}`)
        .send({ token: freshToken }),
      request(app)
        .post('/api/v1/team/invitations/accept')
        .set('Authorization', `Bearer ${invitee.accessToken}`)
        .send({ token: freshToken }),
    ]);
    expect([a1.status, a2.status].sort()).toEqual([200, 404]);
  });

  it('auto-revokes organization API keys when creator is demoted or removed from the organization', async () => {
    // Re-promote adminUser to ORG_OWNER (which holds apikeys:manage; owner remains as other ORG_OWNER)
    const member = await prisma.organizationMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: owner.orgId, userId: adminUser.userId } },
    });
    const prom = await request(app)
      .patch(`/api/v1/team/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ role: 'ORG_OWNER' });
    expect(prom.status).toBe(200);

    // adminUser creates key1 & key2
    const key1Res = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${adminUser.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ name: 'Stage14 Key 1', scopes: ['leads:read'] });
    expect(key1Res.status).toBe(201);
    const key1 = key1Res.body.data.plaintextKey as string;
    const key1Id = key1Res.body.data.apiKey.id as string;

    const extOk = await request(app).get('/api/external/v1/leads').set('X-API-Key', key1);
    expect(extOk.status).toBe(200);

    // Demoting adminUser below apikeys:manage revokes key1 immediately
    const demote = await request(app)
      .patch(`/api/v1/team/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ role: 'SALES_REP' });
    expect(demote.status).toBe(200);

    const extAfterDemote = await request(app).get('/api/external/v1/leads').set('X-API-Key', key1);
    expect(extAfterDemote.status).toBe(401);

    const dbKey1 = await prisma.aPIKey.findUnique({ where: { id: key1Id } });
    expect(dbKey1?.revokedAt).toBeTruthy();

    // Promote back to ORG_OWNER, mint key2, then remove member entirely -> key2 auto-revoked
    await request(app)
      .patch(`/api/v1/team/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ role: 'ORG_OWNER' });
    const key2Res = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${adminUser.accessToken}`)
      .set('X-Organization-Id', owner.orgId)
      .send({ name: 'Stage14 Key 2', scopes: ['leads:read'] });
    expect(key2Res.status).toBe(201);
    const key2 = key2Res.body.data.plaintextKey as string;

    const rem = await request(app)
      .delete(`/api/v1/team/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Organization-Id', owner.orgId);
    expect(rem.status).toBe(200);

    const extAfterRemove = await request(app).get('/api/external/v1/leads').set('X-API-Key', key2);
    expect(extAfterRemove.status).toBe(401);
  });
});
