import { afterEach, describe, expect, it } from 'vitest';
import { setOutboundTransportForTests, type OutboundTransport } from './core/secure-fetch.js';
import { getProviderAdapter } from './providers/tier-adapters.js';

/**
 * G5: the retry matrix, per provider, through each adapter's real send code. The transport is
 * replaced below the URL policy, so no DNS lookup or connection is made.
 */

type Reply = number | Error;
function transport(replies: Reply[]): { t: OutboundTransport; calls: () => number } {
  let n = 0;
  const t: OutboundTransport = async (url) => {
    const r = replies[Math.min(n++, replies.length - 1)];
    if (r instanceof Error) throw r;
    const body =
      r >= 200 && r < 300
        ? url.hostname === 'graph.microsoft.com'
          ? ''
          : JSON.stringify({ ok: true, id: 'provider-msg-1', message_id: 'provider-msg-1', _id: 'provider-msg-1' })
        : JSON.stringify({ error: `HTTP ${r}` });
    return { status: r, statusText: '', headers: new Headers({ 'retry-after': '0' }), body: Buffer.from(body) };
  };
  return { t, calls: () => n };
}

const providers = {
  GMAIL: { creds: { accessToken: 'test-token' }, input: {} },
  OUTLOOK: { creds: { accessToken: 'test-token' }, input: {} },
  SMARTLEAD: { creds: { apiKey: 'test-key', campaignId: '101' }, input: { threadId: '555' } },
  INSTANTLY: { creds: { apiKey: 'test-key', fromEmail: 'sender@example.test' }, input: { threadId: 'uuid-1' } },
  HEYREACH: { creds: { apiKey: 'test-key' }, input: { threadId: '77:2-abc==' } },
  LEMLIST: {
    creds: { apiKey: 'test-key', sendUserId: 'usr_test', sendUserMailboxId: 'usm_test', sendUserEmail: 'sender@example.test' },
    input: { contactId: 'ctc_test' },
  },
} as const;

const send = (provider: keyof typeof providers) => {
  const p = providers[provider];
  return getProviderAdapter(provider)!.sendMessage(p.creds as never, {
    accessToken: 'test-token',
    to: 'lead@example.test',
    subject: 'Re: hello',
    bodyText: 'Thanks for the reply',
    ...p.input,
  } as never);
};

const neverConnected = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
const reset = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

afterEach(() => setOutboundTransportForTests(null));

describe.each(Object.keys(providers) as (keyof typeof providers)[])('%s send retry matrix', (provider) => {
  it('2xx: delivered after one request', async () => {
    const tr = transport([provider === 'OUTLOOK' ? 202 : 200]);
    setOutboundTransportForTests(tr.t);
    const r = await send(provider);
    expect(r.delivered).toBe(true);
    expect(tr.calls()).toBe(1);
  });

  it('429: refused, retried at the HTTP layer, then reported retryable (never unknown)', async () => {
    const tr = transport([429]);
    setOutboundTransportForTests(tr.t);
    const r = await send(provider);
    expect(r).toMatchObject({ delivered: false, retryable: true, rateLimited: true });
    expect(r.outcomeUnknown).toBeFalsy();
    expect(tr.calls()).toBeGreaterThan(1);
  });

  it('429 then 2xx: the HTTP-layer retry delivers it once', async () => {
    const tr = transport([429, provider === 'OUTLOOK' ? 202 : 200]);
    setOutboundTransportForTests(tr.t);
    expect((await send(provider)).delivered).toBe(true);
    expect(tr.calls()).toBe(2);
  });

  it.each([503, 500, 502, 504])('%i: outcome unknown, one request, not retryable', async (status) => {
    const tr = transport([status, 200]);
    setOutboundTransportForTests(tr.t);
    const r = await send(provider);
    expect(r).toMatchObject({ delivered: false, retryable: false, outcomeUnknown: true, httpStatus: status });
    expect(tr.calls()).toBe(1);
  });

  it('timeout: outcome unknown, one request', async () => {
    const tr = transport([timeout(), 200]);
    setOutboundTransportForTests(tr.t);
    expect(await send(provider)).toMatchObject({ delivered: false, retryable: false, outcomeUnknown: true });
    expect(tr.calls()).toBe(1);
  });

  it('connection reset mid-request: outcome unknown, one request', async () => {
    const tr = transport([reset(), 200]);
    setOutboundTransportForTests(tr.t);
    expect(await send(provider)).toMatchObject({ delivered: false, retryable: false, outcomeUnknown: true });
    expect(tr.calls()).toBe(1);
  });

  it('connection refused (never reached the provider): retryable, not unknown', async () => {
    const tr = transport([neverConnected(), 200]);
    setOutboundTransportForTests(tr.t);
    const r = await send(provider);
    expect(r).toMatchObject({ delivered: false, retryable: true });
    expect(r.outcomeUnknown).toBeFalsy();
    expect(tr.calls()).toBe(1);
  });

  it('400: permanent refusal, neither retryable nor unknown', async () => {
    const tr = transport([400]);
    setOutboundTransportForTests(tr.t);
    const r = await send(provider);
    expect(r).toMatchObject({ delivered: false, retryable: false });
    expect(r.outcomeUnknown).toBeFalsy();
  });
});
