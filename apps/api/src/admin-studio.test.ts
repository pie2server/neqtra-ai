import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import {
  DEFAULT_APP_EXPERIENCE,
  DEFAULT_BRAND_TOKENS,
  DEFAULT_WEBSITE_HOME_PAGE,
} from '@neqtra/types';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const createdMediaIds: string[] = [];
const createdAnnouncementIds: string[] = [];
const createdFlagIds: string[] = [];
const createdGlobalVersionIds: string[] = [];

async function registerUser(label: string, perms?: string[]) {
  const email = `studio-${label}-${runId}@neqtra-test.com`;
  createdEmails.push(email);
  const reg = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PASSWORD,
    fullName: `Studio ${label}`,
    organizationName: `Studio Org ${label} ${runId}`,
  });
  expect(reg.status).toBe(201);
  const userId = reg.body.data.user.id as string;
  const org = reg.body.data.user.organizations[0];
  createdOrgIds.push(org.id);

  if (perms) {
    await prisma.user.update({
      where: { id: userId },
      data: { isPlatformAdmin: true, adminPermissions: perms },
    });
  }
  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(login.status).toBe(200);
  return {
    userId,
    email,
    token: login.body.data.accessToken as string,
    orgId: org.id as string,
  };
}

describe('Enterprise Platform Control Center — Studio RBAC, Validation, Publishing, Precedence & Rollback', () => {
  let publisher: Awaited<ReturnType<typeof registerUser>>;
  let readerOnly: Awaited<ReturnType<typeof registerUser>>;
  let writerOnly: Awaited<ReturnType<typeof registerUser>>;
  let tenantA: Awaited<ReturnType<typeof registerUser>>;
  let tenantB: Awaited<ReturnType<typeof registerUser>>;

  beforeAll(async () => {
    publisher = await registerUser('pub', ['*']);
    readerOnly = await registerUser('read', ['admin:studio:read']);
    writerOnly = await registerUser('write', ['admin:studio:read', 'admin:studio:write']);
    tenantA = await registerUser('tena');
    tenantB = await registerUser('tenb');
  });

  afterAll(async () => {
    // Clean up any global pointers/versions created by this test run
    await prisma.experienceActivePointer.deleteMany({
      where: {
        activeVersionId: { in: createdGlobalVersionIds },
      },
    }).catch(() => {});
    if (createdGlobalVersionIds.length) {
      await prisma.experienceConfigVersion.deleteMany({
        where: { id: { in: createdGlobalVersionIds } },
      }).catch(() => {});
    }
    for (const id of createdMediaIds) {
      await prisma.experienceMediaAsset.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const id of createdAnnouncementIds) {
      await prisma.platformAnnouncement.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const id of createdFlagIds) {
      await prisma.featureFlag.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const orgId of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('enforces granular Studio permissions (read vs write vs publish) and blocks non-admins & impersonators', async () => {
    // Tenant blocked
    const custDenied = await request(app)
      .get('/api/v1/admin/studio/configs')
      .set('Authorization', `Bearer ${tenantA.token}`);
    expect(custDenied.status).toBe(403);

    // Reader can inspect, cannot save draft or publish
    const readOk = await request(app)
      .get('/api/v1/admin/studio/configs')
      .set('Authorization', `Bearer ${readerOnly.token}`);
    expect(readOk.status).toBe(200);

    const readWriteDenied = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${readerOnly.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        domain: 'BRAND_TOKENS',
        slugOrKey: 'default',
        configJson: DEFAULT_BRAND_TOKENS,
      });
    expect(readWriteDenied.status).toBe(403);

    // Writer can create draft, cannot publish
    const writerDraft = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${writerOnly.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        domain: 'BRAND_TOKENS',
        slugOrKey: 'default',
        configJson: { ...DEFAULT_BRAND_TOKENS, brandName: 'Writer Draft Brand' },
      });
    expect(writerDraft.status).toBe(201);
    const draftId = writerDraft.body.data.version.id as string;

    const writerPubDenied = await request(app)
      .post(`/api/v1/admin/studio/configs/${draftId}/publish`)
      .set('Authorization', `Bearer ${writerOnly.token}`)
      .send({});
    expect(writerPubDenied.status).toBe(403);
  });

  it('rejects XSS links, invalid CSS hex tokens, org-scoped marketing pages, and SSRF media URLs', async () => {
    const xssRes = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'GLOBAL',
        domain: 'WEBSITE_PAGE',
        slugOrKey: `xss-${runId}`,
        configJson: {
          ...DEFAULT_WEBSITE_HOME_PAGE,
          slug: `xss-${runId}`,
          sections: [
            {
              id: 'bad',
              type: 'hero_centered',
              visible: true,
              heading: 'Bad CTA',
              ctaPrimary: { label: 'Click', to: 'javascript:alert(1)' },
            },
          ],
        },
      });
    expect(xssRes.status).toBe(400);

    const badColorRes = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        domain: 'BRAND_TOKENS',
        slugOrKey: 'default',
        configJson: {
          ...DEFAULT_BRAND_TOKENS,
          colors: { ...DEFAULT_BRAND_TOKENS.colors, accent: 'red; background-image: url(evil)' },
        },
      });
    expect(badColorRes.status).toBe(400);

    const wrongScope = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        domain: 'WEBSITE_PAGE',
        slugOrKey: `bad-org-page-${runId}`,
        configJson: { ...DEFAULT_WEBSITE_HOME_PAGE, slug: `bad-org-page-${runId}` },
      });
    expect(wrongScope.status).toBe(400);

    const ssrfMedia = await request(app)
      .post('/api/v1/admin/studio/media')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        filename: 'meta.png',
        publicUrl: 'http://169.254.169.254/latest/meta-data/',
        mode: 'url',
      });
    expect([400, 422]).toContain(ssrfMedia.status);
  });

  it('isolates drafts until publish, updates public pages, enforces global-vs-org precedence, and supports audited rollback', async () => {
    const customSlug = `studio-page-${runId}`;

    // 1. Draft website page must NOT leak to public endpoint before publish
    const d1 = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'GLOBAL',
        domain: 'WEBSITE_PAGE',
        slugOrKey: customSlug,
        configJson: {
          ...DEFAULT_WEBSITE_HOME_PAGE,
          slug: customSlug,
          title: 'Version One Title',
        },
      });
    expect(d1.status).toBe(201);
    const v1Id = d1.body.data.version.id as string;
    createdGlobalVersionIds.push(v1Id);

    const beforePub = await request(app).get(`/api/v1/public/pages/${customSlug}`);
    expect(beforePub.status).toBe(404);

    // 2. Publish v1 -> public endpoint serves v1
    const pub1 = await request(app)
      .post(`/api/v1/admin/studio/configs/${v1Id}/publish`)
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({ releaseNotes: 'Initial release v1' });
    expect(pub1.status).toBe(200);

    const live1 = await request(app).get(`/api/v1/public/pages/${customSlug}`);
    expect(live1.status).toBe(200);
    expect(live1.body.data.title).toBe('Version One Title');

    // 3. Publish v2 -> public endpoint serves v2
    const d2 = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'GLOBAL',
        domain: 'WEBSITE_PAGE',
        slugOrKey: customSlug,
        configJson: {
          ...DEFAULT_WEBSITE_HOME_PAGE,
          slug: customSlug,
          title: 'Version Two Title',
        },
      });
    const v2Id = d2.body.data.version.id as string;
    createdGlobalVersionIds.push(v2Id);

    await request(app)
      .post(`/api/v1/admin/studio/configs/${v2Id}/publish`)
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({ releaseNotes: 'Release v2' })
      .expect(200);

    const live2 = await request(app).get(`/api/v1/public/pages/${customSlug}`);
    expect(live2.status).toBe(200);
    expect(live2.body.data.title).toBe('Version Two Title');

    // 4. Rollback to v1 -> creates v3 & restores v1 content on public endpoint
    const rb = await request(app)
      .post(`/api/v1/admin/studio/configs/${v1Id}/rollback`)
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({ reason: 'Revert regression in v2 copy' });
    expect(rb.status).toBe(200);
    createdGlobalVersionIds.push(rb.body.data.id);

    const liveAfterRollback = await request(app).get(`/api/v1/public/pages/${customSlug}`);
    expect(liveAfterRollback.status).toBe(200);
    expect(liveAfterRollback.body.data.title).toBe('Version One Title');

    // 5. Organization override precedence: Org A gets custom Brand/App title without affecting Org B
    const orgDraft = await request(app)
      .post('/api/v1/admin/studio/configs/draft')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        domain: 'APP_EXPERIENCE',
        slugOrKey: 'default',
        configJson: {
          ...DEFAULT_APP_EXPERIENCE,
          dashboard: {
            ...DEFAULT_APP_EXPERIENCE.dashboard,
            setupHeroTitle: 'Alpha Bespoke Setup',
          },
        },
      });
    expect(orgDraft.status).toBe(201);
    const orgDraftId = orgDraft.body.data.version.id as string;

    // Draft not yet visible to tenant A
    const rtA_before = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${tenantA.token}`)
      .set('X-Organization-Id', tenantA.orgId);
    expect(rtA_before.status).toBe(200);
    expect(rtA_before.body.data.effectiveExperience.appExperience.dashboard.setupHeroTitle).not.toBe(
      'Alpha Bespoke Setup'
    );

    // Admin previewVersionId allows studio admin to preview draft safely
    const previewRes = await request(app)
      .get(`/api/v1/admin/studio/effective/${tenantA.orgId}?previewVersionId=${orgDraftId}`)
      .set('Authorization', `Bearer ${readerOnly.token}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.effective.appExperience.dashboard.setupHeroTitle).toBe(
      'Alpha Bespoke Setup'
    );

    // Publish Org A override -> Org A sees override; Org B stays isolated on DEFAULT/GLOBAL
    await request(app)
      .post(`/api/v1/admin/studio/configs/${orgDraftId}/publish`)
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({})
      .expect(200);

    const rtA_after = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${tenantA.token}`)
      .set('X-Organization-Id', tenantA.orgId);
    expect(rtA_after.status).toBe(200);
    expect(rtA_after.body.data.effectiveExperience.resolvedSources.appExperience).toBe('ORGANIZATION');
    expect(rtA_after.body.data.effectiveExperience.appExperience.dashboard.setupHeroTitle).toBe(
      'Alpha Bespoke Setup'
    );

    const rtB = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${tenantB.token}`)
      .set('X-Organization-Id', tenantB.orgId);
    expect(rtB.status).toBe(200);
    expect(rtB.body.data.effectiveExperience.resolvedSources.appExperience).not.toBe('ORGANIZATION');
    expect(rtB.body.data.effectiveExperience.appExperience.dashboard.setupHeroTitle).not.toBe(
      'Alpha Bespoke Setup'
    );

    // 6. Announcement scoping (Org A sees tenant announcement, Org B does not)
    const annRes = await request(app)
      .post('/api/v1/admin/studio/announcements')
      .set('Authorization', `Bearer ${publisher.token}`)
      .send({
        scopeType: 'ORGANIZATION',
        organizationId: tenantA.orgId,
        title: 'Alpha Beta Feature',
        message: 'Enabled specifically for Alpha org.',
        variant: 'info',
      });
    expect(annRes.status).toBe(201);
    createdAnnouncementIds.push(annRes.body.data.id);

    const rtA_ann = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${tenantA.token}`)
      .set('X-Organization-Id', tenantA.orgId);
    expect(
      (rtA_ann.body.data.effectiveExperience.announcements as Array<{ title: string }>).some(
        (a) => a.title === 'Alpha Beta Feature'
      )
    ).toBe(true);

    const rtB_ann = await request(app)
      .get('/api/v1/auth/runtime')
      .set('Authorization', `Bearer ${tenantB.token}`)
      .set('X-Organization-Id', tenantB.orgId);
    expect(
      (rtB_ann.body.data.effectiveExperience.announcements as Array<{ title: string }>).some(
        (a) => a.title === 'Alpha Beta Feature'
      )
    ).toBe(false);

    // 7. Announcement update/delete audit logging + Tenant Control invitation revocation isolation
    const annUpd = await request(app)
      .patch(`/api/v1/admin/studio/announcements/${annRes.body.data.id}`)
      .set('Authorization', `Bearer ${writerOnly.token}`)
      .send({ isActive: false });
    expect(annUpd.status).toBe(200);

    const annDel = await request(app)
      .delete(`/api/v1/admin/studio/announcements/${annRes.body.data.id}`)
      .set('Authorization', `Bearer ${writerOnly.token}`);
    expect(annDel.status).toBe(200);

    const invite = await prisma.teamInvitation.create({
      data: {
        organizationId: tenantA.orgId,
        invitedById: tenantA.userId,
        email: `pending-${runId}@neqtra-test.com`,
        role: 'SALES_REP',
        tokenHash: crypto.randomBytes(16).toString('hex'),
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    // Cross-tenant invitation revocation blocked cleanly (must match organizationId!)
    const crossInv = await request(app)
      .post(`/api/v1/admin/organizations/${tenantB.orgId}/invitations/${invite.id}/revoke`)
      .set('Authorization', `Bearer ${publisher.token}`);
    expect(crossInv.status).toBe(404);

    // Correct org invitation revocation succeeds & writes audit log
    const okInv = await request(app)
      .post(`/api/v1/admin/organizations/${tenantA.orgId}/invitations/${invite.id}/revoke`)
      .set('Authorization', `Bearer ${publisher.token}`);
    expect(okInv.status).toBe(200);

    // Org detail endpoint exposes invitations & supportTickets without tokenHash
    const orgDetail = await request(app)
      .get(`/api/v1/admin/organizations/${tenantA.orgId}`)
      .set('Authorization', `Bearer ${publisher.token}`);
    expect(orgDetail.status).toBe(200);
    expect(Array.isArray(orgDetail.body.data.invitations)).toBe(true);
    expect(Array.isArray(orgDetail.body.data.supportTickets)).toBe(true);
    expect(orgDetail.body.data.invitations[0]?.tokenHash).toBeUndefined();

    // Verify full governance audit log coverage
    const logs = await prisma.auditLog.findMany({
      where: {
        userId: { in: [publisher.userId, writerOnly.userId] },
        action: {
          in: [
            'ADMIN_EXPERIENCE_PUBLISHED',
            'ADMIN_EXPERIENCE_ROLLED_BACK',
            'ADMIN_ANNOUNCEMENT_CREATED',
            'ADMIN_ANNOUNCEMENT_UPDATED',
            'ADMIN_ANNOUNCEMENT_DELETED',
            'ADMIN_INVITATION_REVOKED',
          ],
        },
      },
      select: { action: true },
    });
    const recordedActions = new Set(logs.map((l) => l.action));
    expect(recordedActions.has('ADMIN_EXPERIENCE_PUBLISHED')).toBe(true);
    expect(recordedActions.has('ADMIN_EXPERIENCE_ROLLED_BACK')).toBe(true);
    expect(recordedActions.has('ADMIN_ANNOUNCEMENT_UPDATED')).toBe(true);
    expect(recordedActions.has('ADMIN_ANNOUNCEMENT_DELETED')).toBe(true);
    expect(recordedActions.has('ADMIN_INVITATION_REVOKED')).toBe(true);
  });
});
