import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';

// Operator-trusted self-hosted deployment: env enables private networks for OLLAMA only.
process.env.OLLAMA_ALLOW_PRIVATE_NETWORK = 'true';
const { createApp } = await import('./app.js');

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
let token = '';
let orgId = '';
let email = '';

describe('N5: trusted self-hosted Ollama (OLLAMA_ALLOW_PRIVATE_NETWORK=true)', () => {
  let fakeOllama: http.Server;
  let hits = 0;
  let port = 0;

  beforeAll(async () => {
    email = `s13-trusted-${runId}@neqtra-test.com`;
    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword123!',
      fullName: 'S13 Trusted',
      organizationName: `S13 Trusted ${runId}`,
    });
    expect(res.status).toBe(201);
    token = res.body.data.accessToken;
    orgId = res.body.data.user.organizations[0].id;
    fakeOllama = http.createServer((_q, r) => {
      hits++;
      r.setHeader('content-type', 'application/json');
      r.end(JSON.stringify({ models: [{ name: 'llama3' }] }));
    });
    await new Promise<void>((r) => fakeOllama.listen(0, '127.0.0.1', r));
    port = (fakeOllama.address() as AddressInfo).port;
  });

  afterAll(async () => {
    fakeOllama?.close();
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });

  const h = () => ({ Authorization: `Bearer ${token}`, 'X-Organization-Id': orgId });

  it('allows a loopback Ollama endpoint and actually reaches it', async () => {
    const created = await request(app)
      .post('/api/v1/ai/providers')
      .set(h())
      .send({ name: 'Self-hosted', type: 'OLLAMA', baseUrl: `http://127.0.0.1:${port}` });
    expect(created.status).toBe(201);
    const test = await request(app).post(`/api/v1/ai/providers/${created.body.data.id}/test`).set(h()).send({});
    expect(test.body.data.ok).toBe(true);
    expect(hits).toBe(1);
  });

  it('still refuses metadata/link-local for Ollama, and private URLs for every other provider type', async () => {
    for (const baseUrl of ['http://169.254.169.254', 'http://[fe80::1]:11434', 'http://metadata.google.internal']) {
      const res = await request(app).post('/api/v1/ai/providers').set(h()).send({ name: 'Bad', type: 'OLLAMA', baseUrl });
      expect(res.status, baseUrl).toBe(400);
    }
    const other = await request(app)
      .post('/api/v1/ai/providers')
      .set(h())
      .send({ name: 'Compat', type: 'OPENAI_COMPATIBLE', baseUrl: `http://127.0.0.1:${port}/v1` });
    expect(other.status).toBe(400);
  });
});
