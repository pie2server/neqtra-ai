import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchTransportForTests, setOutboundTransportForTests } from '@neqtra/integrations';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { getProviderAdapter, signWebhookPayload } from '@neqtra/integrations';
import type {
  AICompletionRequest,
  AICompletionResponse,
  AICompletionTransport,
} from '@neqtra/ai-engine';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { allowOutbound } from './test-support/allow-outbound.js';
import {
  recordAIUsage,
  reserveAICreditsAndBudget,
  setAITransportForTests,
} from './modules/ai/ai.runtime.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const createdOrgIds: string[] = [];
const createdEmails: string[] = [];

class ControllableMockAITransport implements AICompletionTransport {
  public shouldFail = false;

  async testConnection() {
    return { ok: true, latencyMs: 5, availableModels: ['mock-gpt-4o-mini'] };
  }

  async complete(req: AICompletionRequest): Promise<AICompletionResponse> {
    if (this.shouldFail) {
      throw new Error('Upstream LLM provider 503 Unavailable');
    }
    return {
      content: JSON.stringify({
        intent: 'INTERESTED',
        sentiment: 'POSITIVE',
        priority: 'MEDIUM',
        confidence: 0.94,
        entities: {},
        summary: 'Interested prospect',
        recommended_action: 'draft_reply',
        requires_human_review: false,
      }),
      providerType: req.config.providerType,
      modelKey: req.config.modelKey,
      inputTokens: 90,
      outputTokens: 35,
      cachedTokens: 0,
      latencyMs: 10,
      estimatedCostUsd: 0.0001,
      usedFallback: false,
    };
  }
}

describe('P0 Remediation Regression Suite — Real Delivery, Billing Security & Atomic AI Credits', () => {
  let tokenA = '';
  let orgA = '';
  let wsA = '';
  let wsB = '';
  let convId = '';

  const aiTransport = new ControllableMockAITransport();

  beforeAll(async () => {
    setAITransportForTests(aiTransport);
    // Provider HTTP goes through the outbound boundary (node:http); route it via the mocked global fetch.
    setOutboundTransportForTests(fetchTransportForTests);

    const emailA = `p0-a-${runId}@neqtra-test.com`;
    const emailB = `p0-b-${runId}@neqtra-test.com`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post('/api/v1/auth/register').send({
      email: emailA,
      password: 'StrongPassword123!',
      fullName: 'P0 Owner A',
      organizationName: `P0 Org A ${runId}`,
    });
    expect(regA.status).toBe(201);
    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA = regA.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgA);
    allowOutbound(orgA);

    // Org B + Workspace B for cross-workspace credit protection test
    const regB = await request(app).post('/api/v1/auth/register').send({
      email: emailB,
      password: 'StrongPassword123!',
      fullName: 'P0 Owner B',
      organizationName: `P0 Org B ${runId}`,
    });
    expect(regB.status).toBe(201);
    const orgB = regB.body.data.user.organizations[0].id;
    wsB = regB.body.data.user.organizations[0].workspaces[0].id;
    createdOrgIds.push(orgB);
    allowOutbound(orgB);

    // Seed AI provider for Org A
    await prisma.aIProvider.create({
      data: {
        organizationId: orgA,
        type: 'OPENAI',
        name: `P0 OpenAI ${runId}`,
        encryptedApiKey: encryptSecret('sk-test-p0-key', env.ENCRYPTION_KEY),
        defaultModelKey: 'gpt-4o-mini',
        isDefault: true,
        isEnabled: true,
      },
    });

    // Seed Lead + Conversation in wsA
    const leadRes = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        email: `prospect-${runId}@enterprise.example.com`,
        firstName: 'Jordan',
        company: 'Enterprise Inc',
      });
    expect(leadRes.status).toBe(201);

    const convRes = await request(app)
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsA)
      .send({
        contactId: leadRes.body.data.contactId,
        channel: 'email',
        subject: 'Product Demo Follow-up',
        externalThreadId: `thread-${runId}`,
        initialMessage: { bodyText: 'Tell me more about timelines.', direction: 'INBOUND' },
      });
    expect(convRes.status).toBe(201);
    convId = convRes.body.data.id;
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
  });

  // ==========================================================================
  // PHASE 1 — REAL CHANNEL DELIVERY
  // ==========================================================================
  describe('Phase 1 — Real Channel Delivery (No Synthetic SENT)', () => {
    it('never emits synthetic SENT when integration is CONNECTED without credentials or uses NOT_IMPLEMENTED provider', async () => {
      // 1. CONNECTED Gmail WITHOUT OAuthToken / credentials -> blocked, never SENT
      const stubGmail = await prisma.integration.create({
        data: {
          organizationId: orgA,
          workspaceId: wsA,
          provider: 'GMAIL',
          displayName: 'Credential-less Stub',
          status: 'CONNECTED',
        },
      });

      const noCredRes = await request(app)
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Organization-Id', orgA)
        .set('X-Workspace-Id', wsA)
        .send({ bodyText: 'Attempt synthetic send', direction: 'OUTBOUND' });
      expect(noCredRes.status).toBe(422);
      expect(noCredRes.body.error.code).toBe('CHANNEL_CONNECTION_REQUIRED');
      await prisma.integration.delete({ where: { id: stubGmail.id } });

      // 2. CONNECTED SMTP_IMAP (lacks send implementation) -> 501 NOT_IMPLEMENTED & FAILED Message persisted
      const smtpStub = await prisma.integration.create({
        data: {
          organizationId: orgA,
          workspaceId: wsA,
          provider: 'SMTP_IMAP',
          displayName: 'SMTP Unimplemented',
          status: 'CONNECTED',
          credentials: {
            create: {
              organizationId: orgA,
              encryptedPayload: encryptSecret(JSON.stringify({ host: 'smtp.example.com' }), env.ENCRYPTION_KEY),
            },
          },
        },
      });

      const smtpRes = await request(app)
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Organization-Id', orgA)
        .set('X-Workspace-Id', wsA)
        .send({ bodyText: 'Should not pretend SENT on SMTP_IMAP', direction: 'OUTBOUND' });
      expect(smtpRes.status).toBe(501);
      expect(smtpRes.body.error.code).toBe('NOT_IMPLEMENTED');

      const failedRow = await prisma.message.findFirst({
        where: { conversationId: convId, providerName: 'SMTP_IMAP' },
        orderBy: { createdAt: 'desc' },
      });
      expect(failedRow?.deliveryStatus).toBe('FAILED');
      await prisma.integration.delete({ where: { id: smtpStub.id } });
    });

    it('sends real messages across Gmail, Outlook, Smartlead, Instantly, and Lemlist capturing provider external IDs', async () => {
      // Direct adapter tests for Outlook, Smartlead, Instantly, Lemlist + end-to-end API route test for Gmail
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const u = String(url);
        if (u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
          return new Response(JSON.stringify({ id: 'gmail_real_101', threadId: 'thr_101' }), { status: 200 });
        }
        if (u.includes('graph.microsoft.com/v1.0/me/sendMail')) {
          return new Response(null, { status: 202, headers: { 'request-id': 'outlook_req_202' } });
        }
        if (u.includes('server.smartlead.ai/api/v1/campaigns/camp_9/reply-email-thread')) {
          return new Response(JSON.stringify({ id: 'smartlead_msg_303' }), { status: 200 });
        }
        if (u.includes('api.instantly.ai/api/v2/emails/reply')) {
          return new Response(JSON.stringify({ id: 'instantly_uuid_404' }), { status: 200 });
        }
        if (u.includes('api.lemlist.com/api/inbox/email')) {
          // Documented response (developer.lemlist.com, Send Email): { ok, contactId }, no message id.
          return new Response(JSON.stringify({ ok: true, contactId: 'ctc_123' }), { status: 200 });
        }
        return new Response('Unexpected URL', { status: 500 });
      });

      const gmailIntegration = await prisma.integration.create({
        data: {
          organizationId: orgA,
          workspaceId: wsA,
          provider: 'GMAIL',
          displayName: 'Live Gmail',
          status: 'CONNECTED',
          encryptedWebhookSecret: encryptSecret('p0-gmail-webhook-secret', env.ENCRYPTION_KEY),
          accounts: {
            create: {
              organizationId: orgA,
              workspaceId: wsA,
              externalAccountId: 'sales@neqtra-test.com',
              accountEmail: 'sales@neqtra-test.com',
            },
          },
          oauthTokens: {
            create: {
              organizationId: orgA,
              encryptedAccessToken: encryptSecret('gmail_oauth_tok', env.ENCRYPTION_KEY),
              expiresAt: new Date(Date.now() + 3600_000),
            },
          },
        },
      });

      try {
        // Gmail through Express route + duplicate prevention
        const idem = `p0-idem-${runId}`;
        const send1 = await request(app)
          .post(`/api/v1/conversations/${convId}/messages`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('X-Organization-Id', orgA)
          .set('X-Workspace-Id', wsA)
          .send({ bodyText: 'Hello via real Gmail API', direction: 'OUTBOUND', idempotencyKey: idem });
        expect(send1.status).toBe(201);
        expect(send1.body.data.deliveryStatus).toBe('SENT');
        expect(send1.body.data.externalMessageId).toBe('gmail_real_101');

        const sendDup = await request(app)
          .post(`/api/v1/conversations/${convId}/messages`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('X-Organization-Id', orgA)
          .set('X-Workspace-Id', wsA)
          .send({ bodyText: 'Hello via real Gmail API', direction: 'OUTBOUND', idempotencyKey: idem });
        expect(sendDup.status).toBe(200);
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        // Outlook adapter
        const outlookRes = await getProviderAdapter('OUTLOOK')!.sendMessage!(
          { accessToken: 'ms_tok' },
          { accessToken: 'ms_tok', to: 'buyer@acme.com', subject: 'Hi', bodyText: 'Outlook body' }
        );
        expect(outlookRes.delivered).toBe(true);
        expect(outlookRes.externalMessageId).toBe('outlook_req_202');

        // Smartlead adapter
        const slRes = await getProviderAdapter('SMARTLEAD')!.sendMessage!(
          { apiKey: 'sl_key' },
          {
            accessToken: '',
            to: 'buyer@acme.com',
            subject: 'Re: Hi',
            bodyText: 'Smartlead reply',
            campaignId: 'camp_9',
            emailStatsId: 'stats_1',
          }
        );
        expect(slRes.delivered).toBe(true);
        expect(slRes.externalMessageId).toBe('smartlead_msg_303');

        // Instantly v2 adapter
        const instRes = await getProviderAdapter('INSTANTLY')!.sendMessage!(
          { apiKey: 'inst_key' },
          {
            accessToken: '',
            fromEmail: 'sender@acme.io',
            to: 'buyer@acme.com',
            subject: 'Re: Hi',
            bodyText: 'Instantly reply',
            replyToUuid: 'uuid_prev_1',
          }
        );
        expect(instRes.delivered).toBe(true);
        expect(instRes.externalMessageId).toBe('instantly_uuid_404');

        // Lemlist adapter
        const lemRes = await getProviderAdapter('LEMLIST')!.sendMessage!(
          { apiKey: 'lem_key', sendUserId: 'usr_1', sendUserMailboxId: 'usm_1', sendUserEmail: 'rep@acme.com' },
          {
            accessToken: '',
            to: 'buyer@acme.com',
            subject: 'Re: Hi',
            bodyText: 'Lemlist reply',
            contactId: 'ctc_123',
            replyToActivityId: 'act_456',
          }
        );
        expect(lemRes.delivered).toBe(true);
        expect(lemRes.externalMessageId).toBeUndefined();

        // Per-integration signed delivery-status webhook updates SENT -> DELIVERED honestly
        const whPayload = {
          eventType: 'email.delivered',
          data: { message_id: 'gmail_real_101', email: `prospect-${runId}@enterprise.example.com` },
        };
        const sig = signWebhookPayload(JSON.stringify(whPayload), 'p0-gmail-webhook-secret');
        const whRes = await request(app)
          .post(`/api/v1/integrations/inbound/gmail/${gmailIntegration.id}`)
          .set('X-Neqtra-Signature', sig.signatureHeader)
          .send(whPayload);
        expect(whRes.status).toBe(201);

        const updatedMsg = await prisma.message.findFirst({
          where: { conversationId: convId, externalMessageId: 'gmail_real_101' },
        });
        expect(updatedMsg?.deliveryStatus).toBe('DELIVERED');
      } finally {
        fetchSpy.mockRestore();
        await prisma.integration.delete({ where: { id: gmailIntegration.id } }).catch(() => {});
      }
    });

    it('handles provider auth failure (401), rate limiting (429 retry), and permanent failure (400) honestly', async () => {
      const gmail = await prisma.integration.create({
        data: {
          organizationId: orgA,
          workspaceId: wsA,
          provider: 'GMAIL',
          displayName: 'Auth Test Gmail',
          status: 'CONNECTED',
          oauthTokens: {
            create: {
              organizationId: orgA,
              encryptedAccessToken: encryptSecret('expired_or_bad_tok', env.ENCRYPTION_KEY),
              expiresAt: new Date(Date.now() + 3600_000),
            },
          },
        },
      });

      try {
        // 1. Permanent failure (400) -> does NOT retry, marks FAILED immediately
        const permSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          new Response(JSON.stringify({ error: { message: 'Invalid recipient address' } }), { status: 400 })
        );
        const permRes = await request(app)
          .post(`/api/v1/conversations/${convId}/messages`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('X-Organization-Id', orgA)
          .set('X-Workspace-Id', wsA)
          .send({ bodyText: 'Permanent 400 test', direction: 'OUTBOUND' });
        expect(permRes.status).toBe(502);
        expect(permRes.body.error.code).toBe('PROVIDER_PERMANENT_ERROR');
        expect(permSpy).toHaveBeenCalledTimes(1);
        permSpy.mockRestore();

        // 2. Rate limiting (429 with Retry-After) -> retries automatically and succeeds on 2nd hit
        let rlHits = 0;
        const rlSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
          rlHits++;
          if (rlHits === 1) {
            return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '0' } });
          }
          return new Response(JSON.stringify({ id: `gmail_after_rl_${runId}`, threadId: 't' }), { status: 200 });
        });
        const rlRes = await request(app)
          .post(`/api/v1/conversations/${convId}/messages`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('X-Organization-Id', orgA)
          .set('X-Workspace-Id', wsA)
          .send({ bodyText: 'Rate limit retry test', direction: 'OUTBOUND' });
        expect(rlRes.status).toBe(201);
        expect(rlRes.body.data.externalMessageId).toBe(`gmail_after_rl_${runId}`);
        expect(rlHits).toBe(2);
        rlSpy.mockRestore();

        // 3. Authentication failure (401) -> marks Integration status = ERROR & returns PROVIDER_AUTH_FAILED
        const authSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), { status: 401 })
        );
        const authRes = await request(app)
          .post(`/api/v1/conversations/${convId}/messages`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('X-Organization-Id', orgA)
          .set('X-Workspace-Id', wsA)
          .send({ bodyText: 'Auth 401 test', direction: 'OUTBOUND' });
        expect(authRes.status).toBe(502);
        expect(authRes.body.error.code).toBe('PROVIDER_AUTH_FAILED');
        expect(authSpy).toHaveBeenCalledTimes(1);
        authSpy.mockRestore();

        const updatedInteg = await prisma.integration.findUnique({ where: { id: gmail.id } });
        expect(updatedInteg?.status).toBe('ERROR');
      } finally {
        await prisma.integration.delete({ where: { id: gmail.id } }).catch(() => {});
      }
    });
  });

  // ==========================================================================
  // PHASE 2 — BILLING WEBHOOK SECURITY
  // ==========================================================================
  describe('Phase 2 — Billing Webhook Security (Raw-Body & Official Stripe SDK)', () => {
    it('fails closed (503) when STRIPE_WEBHOOK_SECRET or RAZORPAY_WEBHOOK_SECRET is missing', async () => {
      const prevStripe = process.env.STRIPE_WEBHOOK_SECRET;
      const prevRzp = process.env.RAZORPAY_WEBHOOK_SECRET;
      delete process.env.STRIPE_WEBHOOK_SECRET;
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
      try {
        // Even signing with the old insecure fallback string MUST be rejected
        const payload = { id: `evt_missing_${runId}`, type: 'invoice.paid' };
        const ts = Math.floor(Date.now() / 1000);
        const oldFallbackSig = crypto
          .createHmac('sha256', 'whsec_test_stripe_secret')
          .update(`${ts}.${JSON.stringify(payload)}`)
          .digest('hex');

        const sRes = await request(app)
          .post('/api/v1/billing/webhooks/stripe')
          .set('stripe-signature', `t=${ts},v1=${oldFallbackSig}`)
          .send(payload);
        expect(sRes.status).toBe(503);
        expect(sRes.body.error.code).toBe('STRIPE_WEBHOOK_SECRET_MISSING');

        const rRes = await request(app)
          .post('/api/v1/billing/webhooks/razorpay')
          .set('x-razorpay-signature', 'deadbeef')
          .send({ event: 'payment.captured' });
        expect(rRes.status).toBe(503);
        expect(rRes.body.error.code).toBe('RAZORPAY_WEBHOOK_SECRET_MISSING');
      } finally {
        if (prevStripe !== undefined) process.env.STRIPE_WEBHOOK_SECRET = prevStripe;
        if (prevRzp !== undefined) process.env.RAZORPAY_WEBHOOK_SECRET = prevRzp;
      }
    });

    it('verifies raw-body Stripe & Razorpay signatures, rejects altered payloads, and deduplicates events', async () => {
      const prevStripe = process.env.STRIPE_WEBHOOK_SECRET;
      const prevRzp = process.env.RAZORPAY_WEBHOOK_SECRET;
      const stripeSecret = 'whsec_p0_real_raw_secret_123';
      const rzpSecret = 'whsec_p0_real_rzp_secret_456';
      process.env.STRIPE_WEBHOOK_SECRET = stripeSecret;
      process.env.RAZORPAY_WEBHOOK_SECRET = rzpSecret;

      try {
        // Raw JSON with non-compact spacing to prove raw wire bytes (not JSON.stringify) are verified
        const rawStripeBody = `{  "id": "evt_raw_${runId}",  "type": "invoice.payment_succeeded",  "data": { "object": { "id": "in_raw_${runId}", "amount_paid": 14900, "currency": "usd", "metadata": { "organizationId": "${orgA}", "planCode": "growth" } } } }`;
        const ts = Math.floor(Date.now() / 1000);
        const validSig = crypto
          .createHmac('sha256', stripeSecret)
          .update(`${ts}.${rawStripeBody}`)
          .digest('hex');

        // Altered payload with same signature -> rejected (401)
        const alteredRes = await request(app)
          .post('/api/v1/billing/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('stripe-signature', `t=${ts},v1=${validSig}`)
          .send(rawStripeBody.replace('14900', '99999'));
        expect(alteredRes.status).toBe(401);

        // Exact raw bytes -> accepted (201) + credits updated to Growth (10000)
        const okRes = await request(app)
          .post('/api/v1/billing/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('stripe-signature', `t=${ts},v1=${validSig}`)
          .send(rawStripeBody);
        expect(okRes.status).toBe(201);

        const subAfter = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
        expect(subAfter?.creditsRemaining).toBe(10000);
        expect(subAfter?.status).toBe('ACTIVE');

        // Duplicate replay -> 200 { duplicate: true }
        const dupRes = await request(app)
          .post('/api/v1/billing/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('stripe-signature', `t=${ts},v1=${validSig}`)
          .send(rawStripeBody);
        expect(dupRes.status).toBe(200);
        expect(dupRes.body.data.duplicate).toBe(true);

        // Invalid & valid Razorpay raw-body checks
        const rawRzp = `{ "event": "payment.failed", "payload": { "payment": { "entity": { "id": "pay_fail_${runId}", "amount": 4900, "currency": "USD", "notes": { "organizationId": "${orgA}" } } } } }`;
        const rzpSig = crypto.createHmac('sha256', rzpSecret).update(rawRzp).digest('hex');

        const badRzp = await request(app)
          .post('/api/v1/billing/webhooks/razorpay')
          .set('Content-Type', 'application/json')
          .set('x-razorpay-signature', 'bad0000')
          .send(rawRzp);
        expect(badRzp.status).toBe(401);

        const okRzp = await request(app)
          .post('/api/v1/billing/webhooks/razorpay')
          .set('Content-Type', 'application/json')
          .set('x-razorpay-signature', rzpSig)
          .set('x-razorpay-event-id', `rzp_fail_${runId}`)
          .send(rawRzp);
        expect(okRzp.status).toBe(201);

        const subPastDue = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
        expect(subPastDue?.status).toBe('PAST_DUE');

        // Restore ACTIVE for Phase 3 credit tests
        const cancelPayload = JSON.stringify({
          id: `evt_cancel_${runId}`,
          type: 'customer.subscription.deleted',
          data: { object: { id: `sub_${runId}`, metadata: { organizationId: orgA } } },
        });
        const cancelSig = crypto
          .createHmac('sha256', stripeSecret)
          .update(`${ts}.${cancelPayload}`)
          .digest('hex');
        const cancelRes = await request(app)
          .post('/api/v1/billing/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('stripe-signature', `t=${ts},v1=${cancelSig}`)
          .send(cancelPayload);
        expect(cancelRes.status).toBe(201);

        const subCancelled = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
        expect(subCancelled?.status).toBe('CANCELLED');
      } finally {
        if (prevStripe === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
        else process.env.STRIPE_WEBHOOK_SECRET = prevStripe;
        if (prevRzp === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
        else process.env.RAZORPAY_WEBHOOK_SECRET = prevRzp;
      }
    });
  });

  // ==========================================================================
  // PHASE 3 — ATOMIC AI CREDIT ACCOUNTING
  // ==========================================================================
  describe('Phase 3 — Atomic AI Credit Accounting', () => {
    it('prevents concurrent overspending/negative balance and refunds failed AI executions', async () => {
      // Activate Org A subscription with exactly 2 credits
      await prisma.subscription.update({
        where: { organizationId: orgA },
        data: { status: 'ACTIVE', creditsRemaining: 2, cancelledAt: null, gracePeriodEndsAt: null },
      });

      // 1. Failed AI request MUST refund reserved credit (balance stays 2)
      aiTransport.shouldFail = true;
      const failCall = await request(app)
        .post('/api/v1/ai/classify')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Organization-Id', orgA)
        .set('X-Workspace-Id', wsA)
        .send({ messageText: 'This AI provider call will fail cleanly' });
      expect(failCall.status).toBeGreaterThanOrEqual(500);
      aiTransport.shouldFail = false;

      const subAfterFail = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
      expect(subAfterFail?.creditsRemaining).toBe(2);

      // 2. Race 5 concurrent AI classify requests when only 2 credits remain
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map((i) =>
          request(app)
            .post('/api/v1/ai/classify')
            .set('Authorization', `Bearer ${tokenA}`)
            .set('X-Organization-Id', orgA)
            .set('X-Workspace-Id', wsA)
            .send({ messageText: `Concurrent message ${i}` })
        )
      );
      const okCount = results.filter((r) => r.status === 201).length;
      const creditErrCount = results.filter(
        (r) => r.status === 402 && r.body?.error?.code === 'INSUFFICIENT_AI_CREDITS'
      ).length;
      expect(okCount).toBe(2);
      expect(creditErrCount).toBe(3);

      const subAfterRace = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
      expect(subAfterRace?.creditsRemaining).toBe(0);

      // 3. Subsequent request with 0 credits fails clearly with 402 INSUFFICIENT_AI_CREDITS
      const zeroCall = await request(app)
        .post('/api/v1/ai/classify')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Organization-Id', orgA)
        .set('X-Workspace-Id', wsA)
        .send({ messageText: 'Zero balance blocked' });
      expect(zeroCall.status).toBe(402);
      expect(zeroCall.body.error.code).toBe('INSUFFICIENT_AI_CREDITS');
    });

    it('deduplicates AI usage events by idempotencyKey and blocks cross-workspace credit spend', async () => {
      await prisma.subscription.update({
        where: { organizationId: orgA },
        data: { status: 'ACTIVE', creditsRemaining: 5 },
      });

      const idemKey = `ai-usage-idem-${runId}`;
      const r1 = await recordAIUsage({
        organizationId: orgA,
        workspaceId: wsA,
        providerType: 'OPENAI',
        modelKey: 'gpt-4o-mini',
        requestType: 'classification',
        inputTokens: 100,
        outputTokens: 20,
        estimatedCostUsd: 0.0001,
        latencyMs: 10,
        idempotencyKey: idemKey,
      });
      const r2 = await recordAIUsage({
        organizationId: orgA,
        workspaceId: wsA,
        providerType: 'OPENAI',
        modelKey: 'gpt-4o-mini',
        requestType: 'classification',
        inputTokens: 100,
        outputTokens: 20,
        estimatedCostUsd: 0.0001,
        latencyMs: 10,
        idempotencyKey: idemKey,
      });
      expect(r1.id).toBe(r2.id);

      const sub = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
      expect(sub?.creditsRemaining).toBe(4);

      // Cross-workspace credit spend attempt (Org A using Org B's workspaceId wsB)
      await expect(reserveAICreditsAndBudget(orgA, wsB, { creditsCost: 1 })).rejects.toThrow(
        /does not belong to/i
      );
      const subAfterCross = await prisma.subscription.findUnique({ where: { organizationId: orgA } });
      expect(subAfterCross?.creditsRemaining).toBe(4);
    });
  });
});
