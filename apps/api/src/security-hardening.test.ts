import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { sanitizeCsvCell } from './lib/csv.js';
import { assertSafeExternalUrl, isPrivateOrReservedIp } from './lib/ssrf.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];

describe('Production Security Hardening Regression Tests', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';
  let tokenB = '';
  let orgB = '';
  let wsB = '';

  beforeAll(async () => {
    const emailA = `sec-a-${runId}@neqtra-test.com`;
    const emailB = `sec-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Sec Owner A',
      organizationName: `Sec Org A ${runId}`,
    });
    expect(regA.status).toBe(201);
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgA);

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Sec Owner B',
      organizationName: `Sec Org B ${runId}`,
    });
    expect(regB.status).toBe(201);
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;
    wsB = regB.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgB);
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  it('blocks SSRF against metadata IPs, private CIDRs, IPv4-mapped IPv6, and localhost across URL inputs', async () => {
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    await expect(assertSafeExternalUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(assertSafeExternalUrl('http://[::ffff:127.0.0.1]:8080/admin')).rejects.toThrow();
    await expect(assertSafeExternalUrl('https://user:pass@example.com/hook')).rejects.toThrow();
    await expect(assertSafeExternalUrl('file:///etc/passwd')).rejects.toThrow();

    // Webhooks endpoint blocks private & metadata targets
    const hookMeta = await request(app)
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ url: 'http://169.254.169.254/latest/meta-data/' });
    expect(hookMeta.status).toBe(400);

    // AI provider baseUrl blocks metadata even on OLLAMA and blocks private IPs on OPENAI_COMPATIBLE
    const aiPrivate = await request(app)
      .post('/api/v1/ai/providers')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({
        name: 'Custom LLM',
        type: 'OPENAI_COMPATIBLE',
        baseUrl: 'http://127.0.0.1:4000/internal',
      });
    expect(aiPrivate.status).toBe(400);

    // Knowledge URL extraction rejects metadata host
    const urlExtract = await request(app)
      .post('/api/v1/knowledge/extract-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ url: 'http://169.254.169.254/latest/meta-data/' });
    expect(urlExtract.status).toBe(400);
  });

  it('prevents cross-tenant Message disclosure via shared idempotencyKey lookup', async () => {
    const contactA = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA,
        firstName: 'Secret',
        email: `secret-a-${runId}@acme.io`,
      },
    });
    const convA = await prisma.conversation.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA,
        contactId: contactA.id,
        channel: 'EMAIL',
        subject: 'Confidential Deal',
      },
    });
    const contactB = await prisma.contact.create({
      data: {
        organizationId: orgB,
        workspaceId: wsB,
        firstName: 'Attacker',
        email: `attacker-b-${runId}@evil.io`,
      },
    });
    const convB = await prisma.conversation.create({
      data: {
        organizationId: orgB,
        workspaceId: wsB,
        contactId: contactB.id,
        channel: 'EMAIL',
        subject: 'Probe',
      },
    });

    const sharedKey = `idem-secret-${runId}`;
    const msgA = await request(app)
      .post(`/api/v1/conversations/${convA.id}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        bodyText: 'Top secret acquisition price $50M',
        direction: 'INBOUND',
        idempotencyKey: sharedKey,
      });
    expect(msgA.status).toBe(201);

    // Tenant B probes with Tenant A's idempotencyKey -> MUST NOT return Tenant A's message!
    const probeB = await request(app)
      .post(`/api/v1/conversations/${convB.id}/messages`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgB)
      .set('X-Workspace-Id', wsB)
      .send({
        bodyText: 'Replay probe',
        direction: 'INBOUND',
        idempotencyKey: sharedKey,
      });
    expect(probeB.status).toBe(409);
    expect(JSON.stringify(probeB.body)).not.toContain('acquisition price');
  });

  it('neutralizes spreadsheet formula injection in exported CSV cells', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(sanitizeCsvCell('+1-800-555-0100')).toBe('"\'+1-800-555-0100"');
    expect(sanitizeCsvCell('@SUM(1+1)')).toBe('"\'@SUM(1+1)"');
    expect(sanitizeCsvCell('Normal Corp')).toBe('"Normal Corp"');
  });
});
