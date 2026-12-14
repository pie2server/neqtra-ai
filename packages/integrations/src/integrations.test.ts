import http from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROVIDER_CATALOG,
  enforceProviderRateLimit,
  generatePkcePair,
  getProviderAdapter,
  resilientFetch,
  setDistributedRateLimiter,
  signWebhookPayload,
  testExternalConnector,
  verifyProviderInboundWebhookSignature,
  verifyWebhookSignature,
} from './index.js';

describe('@neqtra/integrations unit suite', () => {
  afterEach(() => {
    setDistributedRateLimiter(null);
    vi.restoreAllMocks();
  });

  it('generates valid PKCE S256 verifier & challenge pairs', () => {
    const pair = generatePkcePair();
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(40);
    const expected = crypto.createHash('sha256').update(pair.codeVerifier).digest('base64url');
    expect(pair.codeChallenge).toBe(expected);
  });

  it('signs and verifies neqtra-v1, slack-v0, hubspot-v3, and hmac-sha256 webhooks with replay window', () => {
    const rawBody = '{"event":"reply.received","email":"buyer@acme.io"}';
    const secret = 'whsec_test_integration_secret_123';

    // 1. neqtra-v1
    const signed = signWebhookPayload(rawBody, secret);
    expect(verifyWebhookSignature(rawBody, signed.signatureHeader, secret).valid).toBe(true);
    expect(verifyWebhookSignature(`${rawBody} `, signed.signatureHeader, secret).valid).toBe(false);

    // Expired timestamp rejected
    const expired = signWebhookPayload(rawBody, secret, Math.floor(Date.now() / 1000) - 600);
    expect(verifyWebhookSignature(rawBody, expired.signatureHeader, secret).valid).toBe(false);

    // 2. slack-v0
    const ts = String(Math.floor(Date.now() / 1000));
    const slackSig = `v0=${crypto
      .createHmac('sha256', secret)
      .update(`v0:${ts}:${rawBody}`)
      .digest('hex')}`;
    const slackOk = verifyProviderInboundWebhookSignature({
      provider: 'SLACK',
      rawBody,
      secret,
      headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': slackSig },
    });
    expect(slackOk.valid).toBe(true);
    expect(slackOk.scheme).toBe('slack-v0');

    // 3. hubspot-v3
    const hsSig = crypto.createHmac('sha256', secret).update(`${rawBody}${ts}`).digest('base64');
    const hsOk = verifyProviderInboundWebhookSignature({
      provider: 'HUBSPOT',
      rawBody,
      secret,
      headers: { 'x-hubspot-request-timestamp': ts, 'x-hubspot-signature-v3': hsSig },
    });
    expect(hsOk.valid).toBe(true);
    expect(hsOk.scheme).toBe('hubspot-v3');

    // 4. Raw SHA-256 hmac header (Meta/WhatsApp)
    const rawHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const waOk = verifyProviderInboundWebhookSignature({
      provider: 'WHATSAPP_BUSINESS',
      rawBody,
      secret,
      headers: { 'x-hub-signature-256': `sha256=${rawHex}` },
    });
    expect(waOk.valid).toBe(true);
    expect(waOk.scheme).toBe('hmac-sha256');
  });

  it('validates catalog metadata and adapter credential schemas across tiers', async () => {
    expect(PROVIDER_CATALOG.length).toBeGreaterThanOrEqual(23);
    for (const entry of PROVIDER_CATALOG) {
      expect(entry.provider).toBeTruthy();
      expect(entry.setupInstructions).toBeTruthy();
    }

    const smartlead = getProviderAdapter('SMARTLEAD');
    expect(smartlead).toBeDefined();
    expect(smartlead!.validateCredentials({}).valid).toBe(false);
    expect(smartlead!.validateCredentials({ apiKey: 'sl_live_key' }).valid).toBe(true);

    // Unsupported/missing credentials fail closed cleanly
    const failed = await testExternalConnector({ provider: 'UNKNOWN_PROVIDER', credentials: {} });
    expect(failed.ok).toBe(false);
  });

  it('invokes distributed rate limiter hook and retries transient HTTP 429 responses', async () => {
    const limiterMock = vi.fn().mockResolvedValue(undefined);
    setDistributedRateLimiter(limiterMock);
    await enforceProviderRateLimit('GMAIL');
    expect(limiterMock).toHaveBeenCalledWith('GMAIL', 20, 10_000);

    // resilientFetch sends through the outbound boundary (node:http), so a local server stands in
    // for the provider: first 429, then 200. Loopback is reachable only in trusted mode.
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits++;
      res.statusCode = hits === 1 ? 429 : 200;
      res.end(hits === 1 ? 'rate limited' : JSON.stringify({ ok: true }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const res = await resilientFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/test`, {
        provider: 'SMARTLEAD',
        baseBackoffMs: 5,
        maxRetries: 2,
        allowPrivateNetwork: true,
      });
      expect(res.status).toBe(200);
      expect(hits).toBe(2);
    } finally {
      server.close();
    }
  });
});
