import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import request from 'supertest';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { acceptAnyKey } from './test-fetch.js';
import { enforceProviderRateLimit, setDistributedRateLimiter, signWebhookPayload } from '@neqtra/integrations';
import { env } from './config/env.js';
import { createApp } from './app.js';
import {
  closeRedisConnections,
  getRedisHealth,
} from './lib/redis.js';
import { checkDistributedProviderRateLimit } from './lib/redis-rate-limit.js';
import { realtimeBus, type TenantRealtimeEvent } from './lib/realtime.js';
import {
  computeScheduledResumeUtc,
  isBusinessHourInTimeZone,
  isValidIanaTimeZone,
  nextBusinessHourUtc,
} from './lib/timezone.js';
import {
  WORKFLOW_QUEUE_NAME,
  closeBullMQQueues,
  enqueueWorkflowExecutionJob,
  getBullMQQueueMetrics,
  getWorkflowQueue,
} from './workers/queues.js';
import { dispatchDueSequenceJobsToBullMQ, runWorkerRecoveryTick } from './workers/scheduler.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];
const spawnedWorkers: ChildProcess[] = [];

const testBullPrefix = `neqtra_dist_${runId}`;

function waitForChildWorkerReady(child: ChildProcess, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out waiting for spawned worker process to become ready'));
      }
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (text.includes('Standalone Neqtra BullMQ worker online') && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Spawned worker exited prematurely with code ${code}`));
      }
    });
  });
}

describe('Distributed Infrastructure, Multi-Worker BullMQ, Per-Integration Webhooks & Timezones', () => {
  let tokenA = '';
  let orgA = '';
  let ws1 = '';
  let ws2 = '';

  let tokenB = '';
  let orgB = '';

  const prevBullPrefix = process.env.BULLMQ_PREFIX;

  beforeAll(async () => {
    process.env.BULLMQ_PREFIX = testBullPrefix;

    const emailA = `dist-a-${runId}@neqtra-test.com`;
    const emailB = `dist-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'Dist Owner A',
      organizationName: `Dist Org A ${runId}`,
    });
    expect(regA.status).toBe(201);
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    ws1 = regA.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgA);

    const entPlan = await prisma.plan.upsert({
      where: { code: 'enterprise' },
      create: {
        code: 'enterprise',
        name: 'Enterprise',
        monthlyPriceCents: 0,
        yearlyPriceCents: 0,
        maxUsers: 500,
        maxWorkspaces: 100,
        maxAgents: 250,
        maxActiveWorkflows: 500,
        monthlyExecutions: 100000,
        monthlyAiCredits: 100000,
        features: {},
      },
      update: {},
    });
    await prisma.subscription.updateMany({
      where: { organizationId: orgA },
      data: { planId: entPlan.id },
    });

    const ws2Res = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({ name: `Dist WS2 ${runId}`, timezone: 'America/New_York' });
    expect(ws2Res.status).toBe(201);
    ws2 = ws2Res.body.data.id;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'Dist Owner B',
      organizationName: `Dist Org B ${runId}`,
    });
    expect(regB.status).toBe(201);
    tokenB = regB.body.data.accessToken;
    orgB = regB.body.data.user.organizations[0].id;
    createdOrgIds.push(orgB);
  });

  afterAll(async () => {
    for (const child of spawnedWorkers) {
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGTERM');
      }
    }
    await closeBullMQQueues();
    await realtimeBus.shutdown();
    setDistributedRateLimiter(null);

    // Clean up test Redis prefix keys so Redis stays tidy
    try {
      const cleanupClient = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
      const keys = await cleanupClient.keys(`${testBullPrefix}*`);
      const rlKeys = await cleanupClient.keys(`neqtra:test-rl-${runId}:*`);
      if (keys.length + rlKeys.length > 0) {
        await cleanupClient.del([...keys, ...rlKeys]);
      }
      cleanupClient.disconnect(false);
    } catch {
      // ignore if Redis wasn't running
    }

    await closeRedisConnections();

    if (prevBullPrefix === undefined) delete process.env.BULLMQ_PREFIX;
    else process.env.BULLMQ_PREFIX = prevBullPrefix;

    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  // ==========================================================================
  // PHASE 1 — PER-INTEGRATION WEBHOOK SECURITY
  // ==========================================================================
  it('enforces unique encrypted per-integration secrets, raw-body multi-scheme signatures, rotation, replay block & workspace isolation', async () => {
    const slackConn = await acceptAnyKey(() =>
      request(app)
      .post('/api/v1/integrations/slack/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({ displayName: 'WS1 Slack Alerts', credentials: { botToken: 'xoxb-test-token' } })
    );
    expect(slackConn.status).toBe(201);
    const slackId = slackConn.body.data.id as string;
    const slackSecret1 = slackConn.body.data.webhookSecret as string;
    expect(slackSecret1).toMatch(/^whsec_in_/);

    // Verify encryptedWebhookSecret is NEVER leaked in GET endpoints
    const getDetail = await request(app)
      .get(`/api/v1/integrations/${slackId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(getDetail.status).toBe(200);
    expect(getDetail.body.data.encryptedWebhookSecret).toBeUndefined();
    expect(JSON.stringify(getDetail.body)).not.toContain(slackSecret1);

    // JWT_SECRET & global fallback MUST NEVER verify inbound webhooks
    const bodyRaw = `{"event":"message","data":{"from_email":"lead-${runId}@acme.io","text":"Hi via Slack"}}`;
    const jwtSigned = signWebhookPayload(bodyRaw, env.JWT_SECRET);
    const rejJwt = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Neqtra-Signature', jwtSigned.signatureHeader)
      .send(bodyRaw);
    expect(rejJwt.status).toBe(401);

    // Missing integrationId -> 400 INTEGRATION_ID_REQUIRED
    const noIdRes = await request(app)
      .post('/api/v1/integrations/inbound/slack')
      .set('Content-Type', 'application/json')
      .set('X-Neqtra-Signature', jwtSigned.signatureHeader)
      .send(bodyRaw);
    expect(noIdRes.status).toBe(400);
    expect(noIdRes.body.error.code).toBe('INTEGRATION_ID_REQUIRED');

    // Slack v0 raw-body valid signature
    const tsNow = String(Math.floor(Date.now() / 1000));
    const slackSig = `v0=${crypto
      .createHmac('sha256', slackSecret1)
      .update(`v0:${tsNow}:${bodyRaw}`)
      .digest('hex')}`;

    // Cross-workspace spoofing MUST be rejected (403) even with valid signature
    const spoofedWs = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Workspace-Id', ws2)
      .set('X-Slack-Request-Timestamp', tsNow)
      .set('X-Slack-Signature', slackSig)
      .send(bodyRaw);
    expect(spoofedWs.status).toBe(403);
    expect(spoofedWs.body.error.code).toBe('WEBHOOK_WORKSPACE_MISMATCH');

    // Expired timestamp replay (> 5 min) MUST be rejected (401)
    const staleTs = String(Math.floor(Date.now() / 1000) - 600);
    const staleSig = `v0=${crypto
      .createHmac('sha256', slackSecret1)
      .update(`v0:${staleTs}:${bodyRaw}`)
      .digest('hex')}`;
    const staleRes = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Slack-Request-Timestamp', staleTs)
      .set('X-Slack-Signature', staleSig)
      .send(bodyRaw);
    expect(staleRes.status).toBe(401);

    // Valid Slack v0 accepted (201) + duplicate retry idempotently ignored (200)
    const okSlack = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Slack-Request-Timestamp', tsNow)
      .set('X-Slack-Signature', slackSig)
      .send(bodyRaw);
    expect(okSlack.status).toBe(201);
    expect(okSlack.body.data.signatureScheme).toBe('slack-v0');

    const dupSlack = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Slack-Request-Timestamp', tsNow)
      .set('X-Slack-Signature', slackSig)
      .send(bodyRaw);
    expect(dupSlack.status).toBe(200);
    expect(dupSlack.body.data.duplicate).toBe(true);

    // Rotate secret -> invalidates slackSecret1 immediately, accepts slackSecret2
    const rotRes = await request(app)
      .post(`/api/v1/integrations/${slackId}/rotate-webhook-secret`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(rotRes.status).toBe(200);
    const slackSecret2 = rotRes.body.data.webhookSecret as string;
    expect(slackSecret2).not.toBe(slackSecret1);

    const bodyRaw2 = `{"event":"message","data":{"from_email":"lead2-${runId}@acme.io","text":"After rotate"}}`;
    const oldSecretPost = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Neqtra-Signature', signWebhookPayload(bodyRaw2, slackSecret1).signatureHeader)
      .send(bodyRaw2);
    expect(oldSecretPost.status).toBe(401);

    const newSecretPost = await request(app)
      .post(`/api/v1/integrations/inbound/slack/${slackId}`)
      .set('Content-Type', 'application/json')
      .set('X-Neqtra-Signature', signWebhookPayload(bodyRaw2, slackSecret2).signatureHeader)
      .send(bodyRaw2);
    expect(newSecretPost.status).toBe(201);

    // HubSpot v3 signature check on second integration
    const hsConn = await acceptAnyKey(() =>
      request(app)
      .post('/api/v1/integrations/hubspot/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws2)
      .send({ displayName: 'WS2 HubSpot', credentials: { apiKey: 'hs-pat' } })
    );
    const hsId = hsConn.body.data.id as string;
    const hsSecret = hsConn.body.data.webhookSecret as string;
    const hsBody = `{"eventType":"crm.updated","email":"hs-${runId}@acme.io"}`;
    const hsSigV3 = crypto
      .createHmac('sha256', hsSecret)
      .update(`${hsBody}${tsNow}`)
      .digest('base64');
    const hsOk = await request(app)
      .post(`/api/v1/integrations/inbound/hubspot/${hsId}`)
      .set('Content-Type', 'application/json')
      .set('X-HubSpot-Request-Timestamp', tsNow)
      .set('X-HubSpot-Signature-v3', hsSigV3)
      .send(hsBody);
    expect(hsOk.status).toBe(201);
    expect(hsOk.body.data.signatureScheme).toBe('hubspot-v3');
  });

  // ==========================================================================
  // PHASE 3 — WORKSPACE IANA TIMEZONE & DST TRANSITIONS
  // ==========================================================================
  it('validates IANA timezones, handles DST transitions, weekends, half-hour offsets, and UTC persistence', async () => {
    // Reject invalid IANA timezone on Workspace API
    const badTz = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .send({ name: 'Bad TZ WS', timezone: 'Mars/Olympus_Mons' });
    expect(badTz.status).toBe(400);

    expect(isValidIanaTimeZone('America/New_York')).toBe(true);
    expect(isValidIanaTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimeZone('Invalid/Zone')).toBe(false);

    // 1. Weekend deferral in America/New_York (Saturday 14:00 EDT = 18:00Z -> Monday 09:00 EDT = 13:00Z)
    const satNy = new Date('2026-06-13T18:00:00.000Z');
    expect(isBusinessHourInTimeZone(satNy, { timezone: 'America/New_York', startHour: 9, endHour: 17 })).toBe(false);
    const monMorningNy = nextBusinessHourUtc(satNy, { timezone: 'America/New_York', startHour: 9, endHour: 17 });
    expect(monMorningNy.toISOString()).toBe('2026-06-15T13:00:00.000Z');

    // 2. Spring-forward DST transition in America/New_York (2026-03-08 02:00 EST -> 03:00 EDT; Sunday -> Monday 09:00 EDT = 13:00Z!)
    const preDstFriEvening = new Date('2026-03-07T00:00:00.000Z'); // Fri 19:00 EST
    const postDstMon = nextBusinessHourUtc(preDstFriEvening, { timezone: 'America/New_York', startHour: 9, endHour: 17 });
    expect(postDstMon.toISOString()).toBe('2026-03-09T13:00:00.000Z'); // 09:00 EDT = UTC-4 (13:00Z), NOT 14:00Z!

    // 3. Fall-back DST transition in America/New_York (2026-11-01 02:00 EDT -> 01:00 EST; Monday 09:00 EST = 14:00Z!)
    const novWeekend = new Date('2026-10-31T18:00:00.000Z'); // Sat EDT
    const postFallBackMon = nextBusinessHourUtc(novWeekend, { timezone: 'America/New_York', startHour: 9, endHour: 17 });
    expect(postFallBackMon.toISOString()).toBe('2026-11-02T14:00:00.000Z'); // 09:00 EST = UTC-5 (14:00Z)!

    // 4. Half-hour IANA offset (Asia/Kolkata UTC+05:30): 04:00 UTC = 09:30 IST (business hour!) vs 12:30 UTC = 18:00 IST (outside 9-17)
    expect(
      isBusinessHourInTimeZone(new Date('2026-06-15T04:00:00.000Z'), {
        timezone: 'Asia/Kolkata',
        startHour: 9,
        endHour: 17,
      })
    ).toBe(true);
    const kolkataAfterHours = computeScheduledResumeUtc(new Date('2026-06-15T12:30:00.000Z'), {
      delayMinutes: 10,
      timezone: 'Asia/Kolkata',
      businessHoursOnly: true,
      startHour: 9,
      endHour: 17,
    });
    // Next morning 09:00 IST = 03:30 UTC on 2026-06-16
    expect(kolkataAfterHours.toISOString()).toBe('2026-06-16T03:30:00.000Z');
  });

  // ==========================================================================
  // PHASE 2 & 4 — DISTRIBUTED REDIS PUB/SUB, RATE LIMITING & OUTAGE FALLBACK
  // ==========================================================================
  it('enforces distributed Redis rate limits, Pub/Sub cross-instance workspace isolation, and safe Redis outage fallback', async () => {
    const health = await getRedisHealth();
    expect(health.configured).toBe(true);
    expect(health.connected).toBe(true);

    // 1. Distributed Redis atomic rate limit shared across two independent ioredis clients
    const rlClient1 = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
    const rlClient2 = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
    const rlPrefix = `neqtra:test-rl-${runId}`;
    try {
      const results = [];
      for (let i = 0; i < 4; i++) {
        const client = i % 2 === 0 ? rlClient1 : rlClient2;
        results.push(await checkDistributedProviderRateLimit(client, 'GMAIL', 3, 5000, rlPrefix));
      }
      expect(results[0].allowed).toBe(true);
      expect(results[1].allowed).toBe(true);
      expect(results[2].allowed).toBe(true);
      expect(results[3].allowed).toBe(false);
      expect(results[3].retryAfterMs).toBeGreaterThan(0);
    } finally {
      rlClient1.disconnect(false);
      rlClient2.disconnect(false);
    }

    // 2. Cross-instance Redis Pub/Sub & strict workspace isolation
    await realtimeBus.initRedisPubSub();
    expect(realtimeBus.isRedisPubSubReady()).toBe(true);

    const receivedWs1: TenantRealtimeEvent[] = [];
    const receivedWs2: TenantRealtimeEvent[] = [];
    const unsub1 = realtimeBus.subscribe(orgA, ws1, (ev) => receivedWs1.push(ev));
    const unsub2 = realtimeBus.subscribe(orgA, ws2, (ev) => receivedWs2.push(ev));

    // Simulate another API instance publishing over Redis Pub/Sub directly
    const foreignPub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
    try {
      await foreignPub.publish(
        `neqtra:events:${orgA}`,
        JSON.stringify({
          originInstanceId: 'other-api-replica-999',
          event: {
            id: `ev-${runId}`,
            organizationId: orgA,
            workspaceId: ws1,
            type: 'lead.created',
            payload: { email: 'cross-instance@acme.io' },
            timestamp: new Date().toISOString(),
          },
        })
      );
      await new Promise((r) => setTimeout(r, 150));
      expect(receivedWs1.some((e) => e.id === `ev-${runId}`)).toBe(true);
      expect(receivedWs2.some((e) => e.id === `ev-${runId}`)).toBe(false);
    } finally {
      unsub1();
      unsub2();
      foreignPub.disconnect(false);
    }

    // 3. Simulated Redis interruption: fallback rate limiter + BullMQ enqueue fallback never throw
    setDistributedRateLimiter(async () => {
      throw new Error('ECONNREFUSED Redis temporarily unavailable');
    });
    await expect(enforceProviderRateLimit('GMAIL', 5, 1000)).resolves.toBeUndefined();
    setDistributedRateLimiter(null);

    const savedPrefix = process.env.BULLMQ_PREFIX;
    const savedRedisUrl = env.REDIS_URL;
    await closeBullMQQueues();
    (env as { REDIS_URL: string }).REDIS_URL = 'redis://127.0.0.1:6399';
    process.env.BULLMQ_PREFIX = `offline_${runId}`;
    const fallbackOut = await enqueueWorkflowExecutionJob({
      executionId: '11111111-1111-1111-1111-111111111111',
      organizationId: orgA,
      idempotencySuffix: 'offline_test',
    });
    expect(fallbackOut.queued).toBe(false);
    expect(fallbackOut.via).toBe('postgres-fallback');
    await closeBullMQQueues();
    (env as { REDIS_URL: string }).REDIS_URL = savedRedisUrl;
    if (savedPrefix === undefined) delete process.env.BULLMQ_PREFIX;
    else process.env.BULLMQ_PREFIX = savedPrefix;
  });

  // ==========================================================================
  // PHASE 2 & 4 — MULTI-PROCESS COMPETING WORKERS, DELAYS, RETRIES & DLQ
  // ==========================================================================
  it('runs 2 independent OS worker processes executing workflows cleanly without duplicate execution, recovers stalled runs, handles delays & DLQ', async () => {
    const apiRoot = path.resolve(process.cwd());
    const workerEnv = {
      ...process.env,
      NODE_ENV: 'production', // ensures standalone worker executes clean lifecycle outside test shortcuts
      DATABASE_URL: env.DATABASE_URL,
      JWT_SECRET: `dist_worker_jwt_${runId}_0000000000000000`,
      JWT_REFRESH_SECRET: `dist_worker_refresh_${runId}_0000000000000000`,
      ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
      BULLMQ_PREFIX: testBullPrefix,
    };

    const w1 = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: apiRoot,
      env: { ...workerEnv, WORKER_ID: `proc-worker-1-${runId}` },
    });
    const w2 = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: apiRoot,
      env: { ...workerEnv, WORKER_ID: `proc-worker-2-${runId}` },
    });
    spawnedWorkers.push(w1, w2);

    await Promise.all([waitForChildWorkerReady(w1, 20_000), waitForChildWorkerReady(w2, 20_000)]);

    // 1. Create workflow with Delay node (200ms style via manual BullMQ delay + published workflow execution)
    const wfRes = await request(app)
      .post('/api/v1/workflows')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1)
      .send({
        name: `MultiWorker DAG ${runId}`,
        triggerType: 'manual',
        definition: {
          nodes: [
            { nodeKey: 'n1', nodeType: 'trigger', label: 'Start', positionX: 20, positionY: 20, config: {} },
            {
              nodeKey: 'n2',
              nodeType: 'crm_notify_note',
              label: 'Finish',
              positionX: 240,
              positionY: 20,
              config: {},
            },
          ],
          edges: [{ sourceNodeKey: 'n1', targetNodeKey: 'n2', conditionBranch: 'default' }],
        },
      });
    expect(wfRes.status).toBe(201);
    const workflowId = wfRes.body.data.id as string;

    await request(app)
      .post(`/api/v1/workflows/${workflowId}/publish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);

    // Create a PENDING execution and enqueue duplicate jobIds simultaneously against 2 competing OS workers
    const exec = await prisma.workflowExecution.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId,
        triggerEvent: 'manual',
        status: 'PENDING',
        triggerData: {},
      },
    });

    const [enq1, enq2] = await Promise.all([
      enqueueWorkflowExecutionJob({
        executionId: exec.id,
        organizationId: orgA,
        idempotencySuffix: 'competing',
      }),
      enqueueWorkflowExecutionJob({
        executionId: exec.id,
        organizationId: orgA,
        idempotencySuffix: 'competing',
      }),
    ]);
    expect(enq1.queued).toBe(true);
    expect(enq2.queued).toBe(true);

    // Poll DB until competing worker processes complete it
    let finalExec = await prisma.workflowExecution.findUnique({
      where: { id: exec.id },
      include: { nodeExecutions: true },
    });
    for (let i = 0; i < 30 && finalExec?.status !== 'COMPLETED'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      finalExec = await prisma.workflowExecution.findUnique({
        where: { id: exec.id },
        include: { nodeExecutions: true },
      });
    }
    expect(finalExec?.status).toBe('COMPLETED');
    expect(finalExec?.nodeExecutions.length).toBe(2);

    // 2. Delayed job execution over BullMQ (`delayMs: 350`)
    const delayedExec = await prisma.workflowExecution.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId,
        triggerEvent: 'delay',
        status: 'WAITING',
        triggerData: {},
      },
    });
    await enqueueWorkflowExecutionJob({
      executionId: delayedExec.id,
      organizationId: orgA,
      delayMs: 350,
      idempotencySuffix: 'delay_test',
    });

    let delayedDone = await prisma.workflowExecution.findUnique({ where: { id: delayedExec.id } });
    for (let i = 0; i < 30 && delayedDone?.status !== 'COMPLETED'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      delayedDone = await prisma.workflowExecution.findUnique({ where: { id: delayedExec.id } });
    }
    expect(delayedDone?.status).toBe('COMPLETED');

    // 3. Stalled execution recovery + concurrent sequence dispatch across competing workers
    const stalled = await prisma.workflowExecution.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        workflowId,
        triggerEvent: 'manual',
        status: 'RUNNING',
        startedAt: new Date(Date.now() - 10 * 60 * 1000),
        triggerData: {},
      },
    });
    const recSummary = await runWorkerRecoveryTick({ organizationId: orgA, staleThresholdMs: 60_000 });
    expect(recSummary.recoveredStalledExecutions).toBeGreaterThanOrEqual(1);
    const stalledDone = await prisma.workflowExecution.findUnique({ where: { id: stalled.id } });
    expect(stalledDone?.status).toBe('COMPLETED');

    // Concurrent sequence job dispatch across BullMQ workers (opt-out contact -> STOPPED_OPT_OUT once cleanly)
    const seq = await prisma.workflowSequence.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        name: `Distributed Seq ${runId}`,
        respectOptOut: true,
        steps: { create: [{ stepOrder: 1, delayDays: 0, channel: 'email', bodyTemplate: 'Hi' }] },
      },
    });
    const optContact = await prisma.contact.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        email: `dist-optout-${runId}@acme.io`,
        firstName: 'Opt',
        optedOut: true,
      },
    });
    const enrollment = await prisma.workflowEnrollment.create({
      data: {
        organizationId: orgA,
        workspaceId: ws1,
        sequenceId: seq.id,
        contactId: optContact.id,
        currentStep: 0,
        nextRunAt: new Date(Date.now() - 1000),
      },
    });
    await dispatchDueSequenceJobsToBullMQ(orgA);
    let enrDone = await prisma.workflowEnrollment.findUnique({ where: { id: enrollment.id } });
    for (let i = 0; i < 25 && enrDone?.status === 'ACTIVE'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      enrDone = await prisma.workflowEnrollment.findUnique({ where: { id: enrollment.id } });
    }
    expect(enrDone?.status).toBe('STOPPED_OPT_OUT');

    // 4. Graceful shutdown of Worker 1 while Worker 2 stays online
    const exitPromise = new Promise<number | null>((resolve) => w1.on('exit', (code) => resolve(code)));
    w1.kill('SIGTERM');
    const exitCode = await exitPromise;
    expect(exitCode).toBe(0);

    // 5. Worker-status & Failed-Jobs (DLQ) tenant isolation check
    const statusRes = await request(app)
      .get('/api/v1/workflows/worker-status')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', ws1);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.redis.connected).toBe(true);
    expect(statusRes.body.data.bullmq.available).toBe(true);

    // Seed a failed job in DLQ for Org A and verify Org B CANNOT see it
    const wq = getWorkflowQueue();
    const failingJob = await wq.add(
      'workflow.execute',
      { executionId: '00000000-0000-0000-0000-000000000000', organizationId: orgA },
      { attempts: 1, jobId: `dlq_test_${runId}` }
    );
    await failingJob.moveToFailed(new Error('Simulated DLQ failure'), '0', true).catch(() => {});

    const dlqA = await request(app)
      .get('/api/v1/workflows/failed-jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA);
    const dlqB = await request(app)
      .get('/api/v1/workflows/failed-jobs')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgB);
    expect(dlqA.status).toBe(200);
    expect(dlqB.status).toBe(200);
    expect(
      (dlqB.body.data as Array<{ id?: string }>).some((j) => j.id === `dlq_test_${runId}`)
    ).toBe(false);

    const queueStats = await getBullMQQueueMetrics();
    expect(queueStats.available).toBe(true);
    expect(queueStats.queues[WORKFLOW_QUEUE_NAME]).toBeDefined();
  }, 45_000);
});
