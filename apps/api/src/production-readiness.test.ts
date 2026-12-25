import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { deliverSystemEmail, isSystemEmailConfigured } from './lib/dev-mailbox.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PW = 'Prod-Ready-Phrase-99';
const orgIds: string[] = [];
const emails: string[] = [];

interface TestSession {
  token: string;
  orgId: string;
  wsId: string;
  userId: string;
}

async function registerOrg(label: string): Promise<TestSession> {
  const email = `pr-${label}-${runId}@neqtra-test.com`;
  emails.push(email);
  const res = await request(app).post('/api/v1/auth/register').send({
    email,
    password: PW,
    fullName: `PR ${label}`,
    organizationName: `PR Org ${label} ${runId}`,
  });
  expect(res.status).toBe(201);
  const org = res.body.data.user.organizations[0];
  orgIds.push(org.id);
  return {
    token: res.body.data.accessToken,
    orgId: org.id,
    wsId: org.workspaces[0].id,
    userId: res.body.data.user.id,
  };
}

const headersFor = (s: TestSession) => ({
  Authorization: `Bearer ${s.token}`,
  'X-Organization-Id': s.orgId,
  'X-Workspace-Id': s.wsId,
});

beforeAll(async () => {
  await prisma.plan.upsert({
    where: { code: 'starter' },
    create: {
      code: 'starter',
      name: 'Starter',
      monthlyPriceCents: 6000,
      yearlyPriceCents: 57600,
      maxUsers: 5,
      maxWorkspaces: 1,
      maxAgents: 2,
      maxActiveWorkflows: 5,
      monthlyExecutions: 1000,
      monthlyAiCredits: 1000,
      features: {},
    },
    update: {},
  });
});

afterAll(async () => {
  for (const id of orgIds) {
    await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  }
  for (const email of emails) {
    await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  }
});

describe('Production readiness suite (B-1 .. B-4, F-3 / D11)', () => {
  it('B-1: deliverSystemEmail uses dev-mailbox outside prod, fails safe without config, and dispatches Resend payload in prod', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neqtra-mail-'));
    const origNodeEnv = process.env.NODE_ENV;
    const origMailboxDir = process.env.DEV_MAILBOX_DIR;
    const origResendKey = process.env.RESEND_API_KEY;
    const origEmailFrom = process.env.EMAIL_FROM;
    const origResendUrl = process.env.RESEND_API_URL;

    try {
      // Non-production writes JSON file cleanly and never sends over network
      process.env.NODE_ENV = 'test';
      process.env.DEV_MAILBOX_DIR = tmpDir;
      delete process.env.RESEND_API_KEY;
      delete process.env.EMAIL_FROM;
      expect(isSystemEmailConfigured()).toBe(false);

      const devRes = await deliverSystemEmail({
        to: 'user@example.test',
        subject: 'Reset password',
        text: 'Token body',
        kind: 'password_reset',
      });
      expect(devRes.delivered).toBe(true);
      const capturedFiles = await fs.readdir(tmpDir);
      expect(capturedFiles.length).toBe(1);

      // Production without credentials fails safely
      process.env.NODE_ENV = 'production';
      const missingRes = await deliverSystemEmail({
        to: 'user@example.test',
        subject: 'Reset password',
        text: 'Token body',
        kind: 'password_reset',
      });
      expect(missingRes.delivered).toBe(false);

      // Production with credentials dispatches exact Resend API request through transport
      process.env.RESEND_API_KEY = 're_test_key_redacted';
      process.env.EMAIL_FROM = 'Neqtra AI <no-reply@neqtra.ai>';
      process.env.RESEND_API_URL = 'https://api.resend.com/emails';
      expect(isSystemEmailConfigured()).toBe(true);

      const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string; maxRedirects: number }> = [];
      const okRes = await deliverSystemEmail(
        {
          to: 'user@example.test',
          subject: 'Reset your password',
          text: 'https://neqtra.ai/reset?token=abc',
          kind: 'password_reset',
        },
        async (url, init) => {
          calls.push({ url, ...init });
          return { ok: true, status: 200 };
        }
      );
      expect(okRes.delivered).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.resend.com/emails');
      expect(calls[0].method).toBe('POST');
      expect(calls[0].maxRedirects).toBe(0);
      expect(calls[0].headers.Authorization).toBe('Bearer re_test_key_redacted');
      expect(JSON.parse(calls[0].body)).toEqual({
        from: 'Neqtra AI <no-reply@neqtra.ai>',
        to: ['user@example.test'],
        subject: 'Reset your password',
        text: 'https://neqtra.ai/reset?token=abc',
      });

      const failedHttpRes = await deliverSystemEmail(
        { to: 'user@example.test', subject: 's', text: 't', kind: 'password_reset' },
        async () => ({ ok: false, status: 500 })
      );
      expect(failedHttpRes.delivered).toBe(false);

      const thrownRes = await deliverSystemEmail(
        { to: 'user@example.test', subject: 's', text: 't', kind: 'password_reset' },
        async () => {
          throw new Error('network timeout');
        }
      );
      expect(thrownRes.delivered).toBe(false);
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      if (origMailboxDir === undefined) delete process.env.DEV_MAILBOX_DIR;
      else process.env.DEV_MAILBOX_DIR = origMailboxDir;
      if (origResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = origResendKey;
      if (origEmailFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = origEmailFrom;
      if (origResendUrl === undefined) delete process.env.RESEND_API_URL;
      else process.env.RESEND_API_URL = origResendUrl;
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }

    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(typeof healthRes.body.data.systemEmail?.configured).toBe('boolean');
  });

  it('B-2 / Q-4: enforces atomic workspace, agent, user invite, and active workflow quotas', async () => {
    const sess = await registerOrg('quota');
    const hdrs = headersFor(sess);

    // 1. Starter plan has maxWorkspaces: 1 and registerOrg created 1 workspace
    const secondWs = await request(app)
      .post('/api/v1/workspaces')
      .set(hdrs)
      .send({ name: 'Second WS', timezone: 'UTC' });
    expect(secondWs.status).toBe(403);
    expect(secondWs.body.error?.code).toBe('PLAN_LIMIT_REACHED');

    // Upgrade test org's plan limits via a temporary plan with maxWorkspaces=2 and test concurrent creates
    const customPlan = await prisma.plan.create({
      data: {
        code: `quota-test-${runId}`,
        name: 'Quota Test',
        monthlyPriceCents: 9900,
        yearlyPriceCents: 99000,
        maxUsers: 2,
        maxWorkspaces: 2,
        maxAgents: 2,
        maxActiveWorkflows: 2,
        monthlyExecutions: 1000,
        monthlyAiCredits: 1000,
        features: {},
        isActive: false,
      },
    });

    try {
      await prisma.subscription.updateMany({
        where: { organizationId: sess.orgId },
        data: { planId: customPlan.id },
      });

      const concurrentWs = await Promise.all([
        request(app).post('/api/v1/workspaces').set(hdrs).send({ name: 'Race WS A', timezone: 'UTC' }),
        request(app).post('/api/v1/workspaces').set(hdrs).send({ name: 'Race WS B', timezone: 'UTC' }),
        request(app).post('/api/v1/workspaces').set(hdrs).send({ name: 'Race WS C', timezone: 'UTC' }),
      ]);
      const wsSuccesses = concurrentWs.filter((r) => r.status === 201);
      const wsBlocked = concurrentWs.filter(
        (r) => r.status === 403 && r.body.error?.code === 'PLAN_LIMIT_REACHED'
      );
      expect(wsSuccesses).toHaveLength(1);
      expect(wsBlocked).toHaveLength(2);

      // 2. Agent quota (maxAgents: 2)
      const concurrentAgents = await Promise.all([
        request(app).post('/api/v1/ai/agents').set(hdrs).send({
          name: 'Agent 1',
          systemInstructions: 'Be polite and concise in every reply.',
        }),
        request(app).post('/api/v1/ai/agents').set(hdrs).send({
          name: 'Agent 2',
          systemInstructions: 'Be polite and concise in every reply.',
        }),
        request(app).post('/api/v1/ai/agents').set(hdrs).send({
          name: 'Agent 3',
          systemInstructions: 'Be polite and concise in every reply.',
        }),
      ]);
      expect(concurrentAgents.filter((r) => r.status === 201)).toHaveLength(2);
      expect(
        concurrentAgents.filter(
          (r) => r.status === 403 && r.body.error?.code === 'PLAN_LIMIT_REACHED'
        )
      ).toHaveLength(1);

      // Existing resources remain readable even at/over limit
      const listAgents = await request(app).get('/api/v1/ai/agents').set(hdrs);
      expect(listAgents.status).toBe(200);
      expect(listAgents.body.data.length).toBe(2);

      // 3. User / invitation quota (maxUsers: 2 -> 1 existing owner + 1 pending invite allowed, 2nd invite blocked)
      const inv1 = await request(app)
        .post('/api/v1/team/invitations')
        .set(hdrs)
        .send({ email: `inv1-${runId}@neqtra-test.com`, role: 'SALES_REP' });
      expect(inv1.status).toBe(201);

      const inv2 = await request(app)
        .post('/api/v1/team/invitations')
        .set(hdrs)
        .send({ email: `inv2-${runId}@neqtra-test.com`, role: 'SALES_REP' });
      expect(inv2.status).toBe(403);
      expect(inv2.body.error?.code).toBe('PLAN_LIMIT_REACHED');

      // 4. Active workflow quota (maxActiveWorkflows: 2)
      const tplRes = await request(app).get('/api/v1/workflows/templates').set(hdrs);
      expect(tplRes.status).toBe(200);
      const tplKey = tplRes.body.data[0].key;
      const clonedIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const clone = await request(app)
          .post(`/api/v1/workflows/templates/${tplKey}/clone`)
          .set(hdrs);
        expect(clone.status).toBe(201);
        clonedIds.push(clone.body.data.id);
      }

      const pub1 = await request(app).post(`/api/v1/workflows/${clonedIds[0]}/publish`).set(hdrs);
      const pub2 = await request(app).post(`/api/v1/workflows/${clonedIds[1]}/publish`).set(hdrs);
      const pub3 = await request(app).post(`/api/v1/workflows/${clonedIds[2]}/publish`).set(hdrs);
      expect(pub1.status).toBe(201);
      expect(pub2.status).toBe(201);
      expect(pub3.status).toBe(403);
      expect(pub3.body.error?.code).toBe('PLAN_LIMIT_REACHED');
    } finally {
      await prisma.subscription.updateMany({
        where: { organizationId: sess.orgId },
        data: { planId: (await prisma.plan.findUniqueOrThrow({ where: { code: 'starter' } })).id },
      });
      await prisma.plan.delete({ where: { id: customPlan.id } }).catch(() => {});
    }
  });

  it('B-3 / Q-2: serves live active pricing tiers matching DB plans from GET /api/v1/public/plans', async () => {
    const dbPlans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { monthlyPriceCents: 'asc' },
    });
    const res = await request(app).get('/api/v1/public/plans');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(dbPlans.length);
    const starterApi = res.body.data.find((p: { code: string }) => p.code === 'starter');
    const starterDb = dbPlans.find((p) => p.code === 'starter');
    expect(starterApi?.monthlyPriceCents).toBe(starterDb?.monthlyPriceCents);
    expect(starterApi?.yearlyPriceCents).toBe(starterDb?.yearlyPriceCents);
  });

  it('B-4 / F-3 / D11: stores incoming message cleanly as AI_UNAVAILABLE when no AI provider key is configured', async () => {
    const sess = await registerOrg('no-ai');
    const hdrs = headersFor(sess);

    const savedEnv = {
      envOpenAi: env.OPENAI_API_KEY,
      envGemini: env.GEMINI_API_KEY,
      envAnthropic: env.ANTHROPIC_API_KEY,
      procOpenAi: process.env.OPENAI_API_KEY,
      procGemini: process.env.GEMINI_API_KEY,
      procAnthropic: process.env.ANTHROPIC_API_KEY,
      procOllama: process.env.OLLAMA_BASE_URL,
    };

    try {
      env.OPENAI_API_KEY = '';
      env.GEMINI_API_KEY = '';
      env.ANTHROPIC_API_KEY = '';
      delete process.env.OPENAI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.OLLAMA_BASE_URL;

      // Also check if any global provider in test DB has an encryptedApiKey or configured OLLAMA URL
      const readyGlobalDb = await prisma.aIProvider.findFirst({
        where: {
          organizationId: null,
          isEnabled: true,
          OR: [
            { encryptedApiKey: { not: null } },
            { type: 'OLLAMA', baseUrl: { not: null } },
          ],
        },
      });
      if (readyGlobalDb) {
        // Test environment has a configured global provider in DB; verify endpoint responds cleanly
        const avail = await request(app).get('/api/v1/ai/availability').set(hdrs);
        expect(avail.status).toBe(200);
        expect(typeof avail.body.data.configured).toBe('boolean');
        return;
      }

      const avail = await request(app).get('/api/v1/ai/availability').set(hdrs);
      expect(avail.status).toBe(200);
      expect(avail.body.data.configured).toBe(false);

      const incoming = await request(app).post('/api/v1/ai/process-incoming').set(hdrs).send({
        contactEmail: `prospect-${runId}@example.test`,
        firstName: 'Sam',
        lastName: 'Prospect',
        company: 'Acme Co',
        channel: 'email',
        subject: 'Pricing question',
        bodyText: 'Can you share enterprise onboarding details?',
      });
      expect(incoming.status).toBe(201);
      expect(incoming.body.data.outcome).toBe('AI_UNAVAILABLE');
      expect(incoming.body.data.conversationId).toBeTruthy();

      const activity = await prisma.activityEvent.findFirst({
        where: {
          organizationId: sess.orgId,
          workspaceId: sess.wsId,
          conversationId: incoming.body.data.conversationId,
          eventType: 'MESSAGE_RECEIVED',
          title: 'Inbound message stored — AI provider unavailable',
        },
      });
      expect(activity).not.toBeNull();
    } finally {
      env.OPENAI_API_KEY = savedEnv.envOpenAi;
      env.GEMINI_API_KEY = savedEnv.envGemini;
      env.ANTHROPIC_API_KEY = savedEnv.envAnthropic;
      if (savedEnv.procOpenAi !== undefined) process.env.OPENAI_API_KEY = savedEnv.procOpenAi;
      if (savedEnv.procGemini !== undefined) process.env.GEMINI_API_KEY = savedEnv.procGemini;
      if (savedEnv.procAnthropic !== undefined) process.env.ANTHROPIC_API_KEY = savedEnv.procAnthropic;
      if (savedEnv.procOllama !== undefined) process.env.OLLAMA_BASE_URL = savedEnv.procOllama;
    }
  });
});
