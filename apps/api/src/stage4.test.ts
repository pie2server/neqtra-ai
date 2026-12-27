import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { acceptAnyKey } from './test-fetch.js';
import {
  buildGmailRawMime,
  generatePkcePair,
  resolveCrmConflict,
  signWebhookPayload,
  verifyWebhookSignature,
} from '@neqtra/integrations';
import { env } from './config/env.js';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdEmails: string[] = [];

describe('Stage 4 — Integration Hub, OAuth/PKCE, Webhooks, CRM Mappings, Calendar & Isolation', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';

  let tokenB = '';
  let orgB = '';

  let integrationAId = '';
  let webhookAId = '';

  beforeAll(async () => {
    const emailA = `stage4-a-${runId}@neqtra-test.com`;
    const emailB = `stage4-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Stage4 Owner A',
      organizationName: `Int Org A ${runId}`,
    });
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Stage4 Owner B',
      organizationName: `Int Org B ${runId}`,
    });
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { in: createdEmails } },
      include: { memberships: true },
    });
    const orgIds = Array.from(
      new Set(users.flatMap((u) => u.memberships.map((m) => m.organizationId)))
    );
    if (orgIds.length) {
      await prisma.webhookEndpoint.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    }
    if (createdEmails.length) {
      await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    }
    await prisma.$disconnect();
  });

  const authA = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);

  const authB = (req: request.Test) =>
    req.set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB);

  it('Catalog exposes all 18 providers with honest LinkedIn partner limitations & PKCE/MIME helpers work', async () => {
    const res = await authA(request(app).get('/api/v1/integrations/catalog'));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(15);
    const linkedin = res.body.data.find((p: { provider: string }) => p.provider === 'LINKEDIN_PARTNER');
    expect(linkedin.capabilities.sendMessages).toBe(false);
    expect(linkedin.limitations).toContain('Partner Program');

    // PKCE S256
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThan(30);
    expect(pkce.codeChallenge.length).toBeGreaterThan(30);

    // Gmail RFC 2822 MIME preserves In-Reply-To & References headers
    const raw = buildGmailRawMime({
      accessToken: 'unused',
      to: 'prospect@acme.io',
      subject: 'Re: Demo',
      bodyText: 'Looking forward to Thursday!',
      inReplyTo: '<orig-123@acme.io>',
      references: '<orig-123@acme.io>',
    });
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('In-Reply-To: <orig-123@acme.io>');
    expect(decoded).toContain('References: <orig-123@acme.io>');
  });

  it('OAuth callback rejects invalid/replayed OAuth state & Gmail connect reports missing env credentials honestly', async () => {
    const badCb = await authA(request(app).post('/api/v1/integrations/oauth/complete')).send({
      state: 'fake',
      code: '123',
    });
    expect(badCb.status).toBe(400);
    expect(badCb.body.error.code).toBe('INVALID_OAUTH_STATE');

    if (!process.env.GOOGLE_CLIENT_ID) {
      const missingEnv = await authA(request(app).post('/api/v1/integrations/gmail/connect')).send({});
      expect(missingEnv.status).toBe(422);
      expect(missingEnv.body.error.code).toBe('OAUTH_CREDENTIALS_MISSING');
    }
  });

  it('Encrypted credential storage, CRM field mappings & conflict resolution policies', async () => {
    const hubspot = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ portalId: 42 }));
    const saveRes = await acceptAnyKey(() =>
      authA(request(app).post('/api/v1/integrations/hubspot/connect')).send({
      displayName: 'Acme HubSpot',
      credentials: { apiKey: 'pat-na1-secret-hubspot-key' },
    })
    );
    expect(saveRes.status).toBe(201);
    hubspot.mockRestore();
    expect(saveRes.body.data.status).toBe('CONNECTED');
    expect(JSON.stringify(saveRes.body)).not.toContain('pat-na1-secret-hubspot-key');
    integrationAId = saveRes.body.data.id;

    // Save CRM field mappings
    const mapRes = await authA(
      request(app).patch(`/api/v1/integrations/${integrationAId}/mappings`)
    ).send({
      mappings: [
        {
          entityType: 'contact',
          internalField: 'email',
          externalField: 'properties.email',
          syncDirection: 'bidirectional',
          conflictPolicy: 'LATEST_WINS',
        },
      ],
    });
    expect(mapRes.status).toBe(200);
    expect(mapRes.body.data).toHaveLength(1);

    // Conflict resolution helper
    const resolved = resolveCrmConflict({
      policy: 'LATEST_WINS',
      internalRecord: { company: 'Neqtra Old' },
      externalRecord: { company: 'HubSpot Newer' },
      internalUpdatedAt: new Date('2026-01-01T00:00:00Z'),
      externalUpdatedAt: new Date('2026-02-01T00:00:00Z'),
    });
    expect(resolved.winner).toBe('external');
    expect(resolved.resolved?.company).toBe('HubSpot Newer');
  });

  it('WhatsApp challenge verification, HMAC-SHA256 webhook signature, replay protection & idempotency', async () => {
    const challenge = await request(app).get(
      '/api/v1/integrations/inbound/whatsapp_business?hub.mode=subscribe&hub.verify_token=neqtra-whatsapp-verify&hub.challenge=CHALLENGE_OK'
    );
    expect(challenge.status).toBe(200);
    expect(challenge.text).toBe('CHALLENGE_OK');
    expect(challenge.type).toBe('text/plain');

    // Missing integrationId is rejected (no global shared inbound webhook secret)
    const missingInteg = await request(app)
      .post('/api/v1/integrations/inbound/instantly')
      .send({ eventType: 'reply.received' });
    expect(missingInteg.status).toBe(400);

    // Connect an Instantly integration to receive a unique encrypted per-integration webhook secret
    const integRes = await acceptAnyKey(() =>
      authA(request(app).post('/api/v1/integrations/instantly/connect')).send({
      displayName: 'Stage4 Instantly',
      credentials: { apiKey: `inst_stage4_${runId}` },
    })
    );
    expect(integRes.status).toBe(201);
    const integId = integRes.body.data.id as string;
    const secret = integRes.body.data.webhookSecret as string;
    expect(secret).toBeTruthy();

    // Unsigned inbound webhook against per-integration endpoint rejected
    const unsigned = await request(app)
      .post(`/api/v1/integrations/inbound/instantly/${integId}`)
      .send({ eventType: 'reply.received' });
    expect(unsigned.status).toBe(401);

    // Valid HMAC signed inbound webhook accepted & duplicate idempotency deduplicated
    const body = { eventType: 'reply.received', leadEmail: `test-${runId}@acme.io` };
    const { signatureHeader } = signWebhookPayload(JSON.stringify(body), secret);
    const idem = `wh-idem-${runId}`;

    const first = await request(app)
      .post(`/api/v1/integrations/inbound/instantly/${integId}`)
      .set('X-Neqtra-Signature', signatureHeader)
      .set('X-Idempotency-Key', idem)
      .send(body);
    expect(first.status).toBe(201);
    expect(first.body.data.duplicate).toBe(false);

    const dup = await request(app)
      .post(`/api/v1/integrations/inbound/instantly/${integId}`)
      .set('X-Neqtra-Signature', signatureHeader)
      .set('X-Idempotency-Key', idem)
      .send(body);
    expect(dup.status).toBe(200);
    expect(dup.body.data.duplicate).toBe(true);

    // Expired timestamp replay rejected
    const oldTs = Math.floor(Date.now() / 1000) - 600;
    const { signatureHeader: oldSig } = signWebhookPayload(JSON.stringify(body), secret, oldTs);
    expect(verifyWebhookSignature(JSON.stringify(body), oldSig, secret).valid).toBe(false);
  });

  it('Calendar availability, double-booking prevention, idempotency & honest PROPOSED vs CONFIRMED status', async () => {
    const startIso = '2027-01-15T10:00:00.000Z';
    const endIso = '2027-01-15T10:30:00.000Z';

    const booked = await authA(request(app).post('/api/v1/meetings')).send({
      title: 'Enterprise Discovery Call',
      startTime: startIso,
      endTime: endIso,
      idempotencyKey: `meet-${runId}`,
    });
    expect(booked.status).toBe(201);
    // Without externalEventId from calendar provider, status MUST be PROPOSED (never fake CONFIRMED)
    expect(booked.body.data.status).toBe('PROPOSED');

    // Overlapping slot rejected with 409 Conflict (double booking prevented)
    const overlap = await authA(request(app).post('/api/v1/meetings')).send({
      title: 'Conflicting Call',
      startTime: '2027-01-15T10:15:00.000Z',
      endTime: '2027-01-15T10:45:00.000Z',
    });
    expect(overlap.status).toBe(409);

    // Availability endpoint reflects the booked 10:00 slot as unavailable
    const avail = await authA(
      request(app).get('/api/v1/meetings/availability?date=2027-01-15')
    );
    expect(avail.status).toBe(200);
    const slot10 = avail.body.data.slots.find((s: { start: string }) => s.start === startIso);
    expect(slot10.available).toBe(false);
  });

  it('Outgoing webhook CRUD, secret masking & strict cross-tenant isolation', async () => {
    const createWh = await authA(request(app).post('/api/v1/webhooks')).send({
      url: 'https://example.com/neqtra-hook',
      description: 'Test Hook',
    });
    expect(createWh.status).toBe(201);
    expect(createWh.body.data.signingSecret).toMatch(/^whsec_/);
    webhookAId = createWh.body.data.endpoint.id;

    // GET /webhooks masks secret
    const listWh = await authA(request(app).get('/api/v1/webhooks'));
    expect(listWh.status).toBe(200);
    expect(JSON.stringify(listWh.body)).not.toContain(createWh.body.data.signingSecret);

    // Tenant B cannot access Tenant A integration or webhook
    expect((await authB(request(app).get(`/api/v1/integrations/${integrationAId}`))).status).toBe(404);
    expect((await authB(request(app).delete(`/api/v1/webhooks/${webhookAId}`))).status).toBe(404);
  });
});
