import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

describe('Reconstruction Parity — External API (/api/external/v1), MCP (/api/mcp), Agents & Meetings', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';
  let wsB = '';

  let fullApiKey = '';
  let readOnlyLeadsKey = '';
  let revokedKeyId = '';
  let revokedRawKey = '';

  beforeAll(async () => {
    const emailA = `ext-a-${runId}@neqtra-test.com`;
    const emailB = `ext-b-${runId}@neqtra-test.com`;

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'External API Owner A',
      organizationName: `External Org A ${runId}`,
    });
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;

    // Register Tenant B to verify strict workspace / org isolation
    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'External API Owner B',
      organizationName: `External Org B ${runId}`,
    });
    wsB = regB.body.data.user.organizations[0].workspaces[0].id;

    // Create full-scope API key for Org A + wsA
    const k1 = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ name: `Full Key ${runId}`, scopes: ['*'] });
    fullApiKey = k1.body.data.plaintextKey;

    // Create least-privilege leads:read key
    const k2 = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ name: `Read Leads Key ${runId}`, scopes: ['leads:read'] });
    readOnlyLeadsKey = k2.body.data.plaintextKey;

    // Create and revoke a key to verify revocation enforcement
    const k3 = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ name: `Revoked Key ${runId}`, scopes: ['*'] });
    revokedKeyId = k3.body.data.apiKey.id;
    revokedRawKey = k3.body.data.plaintextKey;

    await request(app)
      .delete(`/api/v1/api-keys/${revokedKeyId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { name: { in: [`External Org A ${runId}`, `External Org B ${runId}`] } },
    });
    await prisma.user.deleteMany({
      where: { email: { in: [`ext-a-${runId}@neqtra-test.com`, `ext-b-${runId}@neqtra-test.com`] } },
    });
  });

  it('refuses an unknown reply status with a clear message', async () => {
    const get = (status: string) =>
      request(app).get('/api/external/v1/replies').query({ status }).set('X-API-Key', fullApiKey);
    expect((await get('nonsense')).status).toBe(400);
    expect((await get('pending')).status).toBe(200);
    expect((await get('all')).status).toBe(200);
  });

  it('rejects unauthenticated, invalid, and revoked API keys on /api/external/v1 and /api/mcp', async () => {
    const noKey = await request(app).get('/api/external/v1/me');
    expect(noKey.status).toBe(401);

    const badKey = await request(app)
      .get('/api/external/v1/me')
      .set('X-API-Key', 'nq_live_invalid_secret');
    expect(badKey.status).toBe(401);

    const revoked = await request(app)
      .get('/api/external/v1/me')
      .set('X-API-Key', revokedRawKey);
    expect(revoked.status).toBe(401);

    const mcpNoKey = await request(app)
      .post('/api/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(mcpNoKey.status).toBe(401);
  });

  it('enforces API key scope boundaries and blocks cross-tenant workspace escalation', async () => {
    const deniedAgents = await request(app)
      .get('/api/external/v1/inbox-managers')
      .set('X-API-Key', readOnlyLeadsKey);
    expect(deniedAgents.status).toBe(403);

    const deniedWrite = await request(app)
      .post('/api/external/v1/leads')
      .set('X-API-Key', readOnlyLeadsKey)
      .send({ firstName: 'Denied', email: `denied-${runId}@acme.io` });
    expect(deniedWrite.status).toBe(403);

    const allowedRead = await request(app)
      .get('/api/external/v1/leads')
      .set('X-API-Key', readOnlyLeadsKey);
    expect(allowedRead.status).toBe(200);

    // Cross-workspace spoofing must fail with 403
    const crossWs = await request(app)
      .get('/api/external/v1/me')
      .set('X-API-Key', fullApiKey)
      .set('X-Workspace-Id', wsB);
    expect(crossWs.status).toBe(403);
  });

  it('supports External REST v1 CRUD, agents lifecycle, meetings reschedule/no-show, and MCP tools', async () => {
    // 1. External API /me & lead creation
    const me = await request(app)
      .get('/api/external/v1/me')
      .set('X-API-Key', fullApiKey);
    expect(me.status).toBe(200);
    expect(me.body.data.organization.id).toBe(orgA);

    const extLead = await request(app)
      .post('/api/external/v1/leads')
      .set('X-API-Key', fullApiKey)
      .send({
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: `ada-${runId}@analytical.io`,
        company: 'Analytical Engines',
      });
    expect(extLead.status).toBe(201);
    expect(extLead.body.data.contact.email).toBe(`ada-${runId}@analytical.io`);

    // 2. MCP Discovery + JSON-RPC initialize / tools/list / tools/call
    const manifest = await request(app).get('/api/mcp');
    expect(manifest.status).toBe(200);
    expect(manifest.body.toolsCount).toBe(20);

    const rpcList = await request(app)
      .post('/api/mcp')
      .set('Authorization', `Bearer ${fullApiKey}`)
      .send({ jsonrpc: '2.0', id: 'list-1', method: 'tools/list' });
    expect(rpcList.status).toBe(200);
    expect(rpcList.body.result.tools.some((t: { name: string }) => t.name === 'create_lead')).toBe(true);

    const mcpLead = await request(app)
      .post('/api/mcp')
      .set('X-API-Key', fullApiKey)
      .send({
        jsonrpc: '2.0',
        id: 'call-1',
        method: 'tools/call',
        params: {
          name: 'create_lead',
          arguments: {
            firstName: 'Grace',
            lastName: 'Hopper',
            email: `grace-${runId}@compiler.io`,
            company: 'US Navy',
          },
        },
      });
    expect(mcpLead.status).toBe(200);

    const summary = await request(app)
      .get('/api/external/v1/analytics/summary')
      .set('X-API-Key', fullApiKey);
    expect(summary.status).toBe(200);
    expect(summary.body.data.leads).toBeGreaterThanOrEqual(2);

    // 3. Agent duplicate, archive, and redraft-history endpoints
    const createdAgent = await request(app)
      .post('/api/v1/ai/agents')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        name: `QA Inbox Agent ${runId}`,
        systemInstructions: 'Always answer concisely using workspace knowledge base only.',
        workingHours: { enabled: true, timezone: 'UTC', startHour: 9, endHour: 17 },
      });
    expect(createdAgent.status).toBe(201);
    const agentId = createdAgent.body.data.id;

    const dup = await request(app)
      .post(`/api/v1/ai/agents/${agentId}/duplicate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
    expect(dup.status).toBe(201);
    expect(dup.body.data.name).toContain('(Copy)');

    const archive = await request(app)
      .post(`/api/v1/ai/agents/${dup.body.data.id}/archive`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
    expect(archive.status).toBe(200);
    expect(archive.body.data.status).toBe('ARCHIVED');

    const redraftHist = await request(app)
      .get(`/api/v1/ai/agents/${agentId}/redraft-history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
    expect(redraftHist.status).toBe(200);
    expect(Array.isArray(redraftHist.body.data)).toBe(true);

    // 4. Meeting reschedule + no-show endpoints
    const start1 = new Date(Date.now() + 86_400_000).toISOString();
    const end1 = new Date(Date.now() + 86_400_000 + 30 * 60 * 1000).toISOString();
    const meeting = await request(app)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        title: `Discovery Call ${runId}`,
        leadId: extLead.body.data.id,
        startTime: start1,
        endTime: end1,
      });
    expect(meeting.status).toBe(201);
    const meetingId = meeting.body.data.id;

    const start2 = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const end2 = new Date(Date.now() + 2 * 86_400_000 + 30 * 60 * 1000).toISOString();
    const resched = await request(app)
      .post(`/api/v1/meetings/${meetingId}/reschedule`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({ startTime: start2, endTime: end2 });
    expect(resched.status).toBe(200);
    expect(new Date(resched.body.data.startTime).toISOString()).toBe(start2);

    const noShow = await request(app)
      .post(`/api/v1/meetings/${meetingId}/no-show`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA);
    expect(noShow.status).toBe(200);
    expect(noShow.body.data.status).toBe('NO_SHOW');
  });
});
