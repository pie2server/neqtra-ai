import { afterEach, describe, expect, it } from 'vitest';
import { resilientFetch } from './core/http.js';
import { setOutboundTransportForTests, type OutboundTransport } from './core/secure-fetch.js';
import { classifySendException, classifySendStatus } from './providers/tier-adapters.js';

// A public IP literal: no DNS lookup, and the transport override answers before any connection.
const URL_ = 'https://93.184.216.34/send';

function scripted(responses: Array<number | Error>): { transport: OutboundTransport; calls: () => number } {
  let n = 0;
  const transport: OutboundTransport = async () => {
    const next = responses[Math.min(n++, responses.length - 1)];
    if (next instanceof Error) throw next;
    return { status: next, statusText: '', headers: new Headers(), body: Buffer.from('{}') };
  };
  return { transport, calls: () => n };
}

const send = (nonIdempotent: boolean) =>
  resilientFetch(URL_, { provider: `TEST_${Math.random()}`, method: 'POST', body: '{}', baseBackoffMs: 1, maxRetries: 2, nonIdempotent });

afterEach(() => setOutboundTransportForTests(null));

describe('non-idempotent sends are not retried when the provider may have accepted them', () => {
  it('a 500 is returned after one attempt (an idempotent request still retries)', async () => {
    const once = scripted([500, 200]);
    setOutboundTransportForTests(once.transport);
    expect((await send(true)).status).toBe(500);
    expect(once.calls()).toBe(1);

    const retried = scripted([500, 200]);
    setOutboundTransportForTests(retried.transport);
    expect((await send(false)).status).toBe(200);
    expect(retried.calls()).toBe(2);
  });

  it('a timeout or dropped connection is thrown after one attempt', async () => {
    const t = scripted([Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), 200]);
    setOutboundTransportForTests(t.transport);
    await expect(send(true)).rejects.toThrow('socket hang up');
    expect(t.calls()).toBe(1);
  });

  it('a 429 (refused by the provider) is still retried', async () => {
    const t = scripted([429, 200]);
    setOutboundTransportForTests(t.transport);
    expect((await send(true)).status).toBe(200);
    expect(t.calls()).toBe(2);
  });
});

describe('send failure classification', () => {
  it.each([
    [429, { retryable: true, rateLimited: true, outcomeUnknown: false }],
    [408, { retryable: true, rateLimited: false, outcomeUnknown: false }],
    [503, { retryable: false, rateLimited: false, outcomeUnknown: true }],
    [500, { retryable: false, rateLimited: false, outcomeUnknown: true }],
    [502, { retryable: false, rateLimited: false, outcomeUnknown: true }],
    [504, { retryable: false, rateLimited: false, outcomeUnknown: true }],
    [400, { retryable: false, rateLimited: false, outcomeUnknown: false }],
    [401, { retryable: false, rateLimited: false, outcomeUnknown: false }],
  ])('HTTP %i', (status, expected) => {
    expect(classifySendStatus(status)).toEqual(expected);
  });

  it('exceptions: never-connected is retryable, mid-flight is unknown, blocked is neither', () => {
    const withCause = (code: string) => Object.assign(new Error('fetch failed'), { cause: { code } });
    expect(classifySendException(withCause('ECONNREFUSED'))).toEqual({ retryable: true, outcomeUnknown: false });
    expect(classifySendException(withCause('ENOTFOUND'))).toEqual({ retryable: true, outcomeUnknown: false });
    expect(classifySendException(withCause('ECONNRESET'))).toEqual({ retryable: false, outcomeUnknown: true });
    expect(classifySendException(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))).toEqual({
      retryable: false,
      outcomeUnknown: true,
    });
    expect(classifySendException(Object.assign(new Error('blocked'), { name: 'OutboundRequestBlockedError' }))).toEqual({
      retryable: false,
      outcomeUnknown: false,
    });
  });
});
