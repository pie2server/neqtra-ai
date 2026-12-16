import { afterEach, describe, expect, it } from 'vitest';
import { setOutboundTransportForTests, type OutboundTransport } from './core/secure-fetch.js';
import { gmailErrorReason } from './providers/gmail.js';
import { getProviderAdapter } from './providers/tier-adapters.js';

/**
 * G10.2 request/response contracts, through each adapter's real send code over a recording fake
 * transport (no DNS lookup or connection). Field names follow the providers' docs:
 * lemlist POST /api/inbox/email, GET /api/senders, GET /api/contacts/{idOrEmail};
 * Gmail error `reason` values (guides/handle-errors).
 */

type Call = { method: string; path: string; body: unknown; auth: string | null };
function recorder(routes: Record<string, { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const t: OutboundTransport = async (url, method, headers, raw) => {
    const text = raw == null ? '' : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
    const auth = new Headers(headers as HeadersInit).get('authorization');
    calls.push({ method, path: url.pathname, body: text ? JSON.parse(text) : null, auth });
    const r = routes[`${method} ${url.pathname}`] ?? { status: 404, body: { error: 'not found' } };
    return { status: r.status, statusText: '', headers: new Headers(), body: Buffer.from(JSON.stringify(r.body)) };
  };
  setOutboundTransportForTests(t);
  return calls;
}
afterEach(() => setOutboundTransportForTests(null));

const lemlist = (creds: Record<string, string>, input: Record<string, unknown> = {}) =>
  getProviderAdapter('LEMLIST')!.sendMessage({ apiKey: 'k', ...creds } as never, {
    to: 'lead@example.test',
    subject: 'Re: pricing',
    bodyText: 'Thanks',
    ...input,
  } as never);
const ok = { status: 200, body: { ok: true, contactId: 'ctc_1' } };
const senders = (channels: object[][]) => ({
  status: 200,
  body: { data: { senders: channels.map((ch, i) => ({ userId: `usr_${i}`, name: 'N', email: `user${i}@example.test`, channels: ch })) } },
});

describe('lemlist POST /api/inbox/email contract', () => {
  it('sends the three documented sender fields from integration settings, plus contactId and message', async () => {
    const calls = recorder({ 'POST /api/inbox/email': ok });
    const r = await lemlist({ sendUserId: 'usr_A', sendUserMailboxId: 'usm_B', sendUserEmail: 'me@example.test' }, { contactId: 'ctc_X' });
    expect(r).toMatchObject({ delivered: true, providerName: 'LEMLIST' });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({
      sendUserId: 'usr_A',
      sendUserEmail: 'me@example.test',
      sendUserMailboxId: 'usm_B',
      contactId: 'ctc_X',
      subject: 'Re: pricing',
      message: 'Thanks',
    });
    expect(calls[0].auth).toBe(`Basic ${Buffer.from(':k').toString('base64')}`);
  });

  it('without settings: the only email mailbox from GET /api/senders is used; contact resolved by email', async () => {
    const calls = recorder({
      'GET /api/senders': senders([[{ type: 'linkedin', id: 'usr_0', label: 'li' }, { type: 'email', id: 'usm_only', label: 'box@example.test', aliases: [] }]]),
      'GET /api/contacts/lead%40example.test': { status: 200, body: { _id: 'ctc_found', email: 'lead@example.test' } },
      'POST /api/inbox/email': ok,
    });
    expect((await lemlist({})).delivered).toBe(true);
    expect(calls.at(-1)!.body).toMatchObject({ sendUserId: 'usr_0', sendUserMailboxId: 'usm_only', sendUserEmail: 'box@example.test', contactId: 'ctc_found' });
  });

  it('several mailboxes: the one whose alias is the From address is chosen, with that alias as sendUserEmail', async () => {
    const calls = recorder({
      'GET /api/senders': senders([
        [{ type: 'email', id: 'usm_a', label: 'a@example.test', aliases: [] }],
        [{ type: 'email', id: 'usm_b', label: 'b@example.test', aliases: ['Sales@Example.test'] }],
      ]),
      'POST /api/inbox/email': ok,
    });
    await lemlist({}, { contactId: 'ctc_X', fromEmail: 'sales@example.test' });
    expect(calls.at(-1)!.body).toMatchObject({ sendUserId: 'usr_1', sendUserMailboxId: 'usm_b', sendUserEmail: 'sales@example.test' });
  });

  it('several mailboxes and no match: a configuration error, and nothing is sent', async () => {
    const calls = recorder({
      'GET /api/senders': senders([[{ type: 'email', id: 'usm_a', label: 'a@example.test' }], [{ type: 'email', id: 'usm_b', label: 'b@example.test' }]]),
      'POST /api/inbox/email': ok,
    });
    const r = await lemlist({}, { contactId: 'ctc_X' });
    expect(r).toMatchObject({ delivered: false, retryable: false });
    expect(r.error).toContain('set sendUserId, sendUserMailboxId and sendUserEmail');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a 2xx without ok: true is an unknown outcome, not a success; the 400 "Alias not found" is a refusal', async () => {
    const creds = { sendUserId: 'usr_A', sendUserMailboxId: 'usm_B', sendUserEmail: 'me@example.test' };
    recorder({ 'POST /api/inbox/email': { status: 200, body: { contactId: 'ctc_1' } } });
    expect(await lemlist(creds, { contactId: 'ctc_X' })).toMatchObject({ delivered: false, outcomeUnknown: true });
    recorder({ 'POST /api/inbox/email': { status: 400, body: { error: 'Alias not found' } } });
    const refused = await lemlist(creds, { contactId: 'ctc_X' });
    expect(refused).toMatchObject({ delivered: false, retryable: false });
    expect(refused.outcomeUnknown).toBeFalsy();
  });
});

describe('Gmail 403: throttles are not authentication failures', () => {
  const gmail403 = (reason: string) => {
    recorder({
      'POST /gmail/v1/users/me/messages/send': {
        status: 403,
        body: { error: { code: 403, message: 'x', errors: [{ domain: 'usageLimits', reason, message: 'x' }], status: 'PERMISSION_DENIED' } },
      },
    });
    return getProviderAdapter('GMAIL')!.sendMessage({ accessToken: 't' } as never, { accessToken: 't', to: 'a@example.test', subject: 's', bodyText: 'b' } as never);
  };

  it.each(['rateLimitExceeded', 'userRateLimitExceeded'])('403 %s: rate limited and retryable, never unknown', async (reason) => {
    const r = await gmail403(reason);
    expect(r).toMatchObject({ delivered: false, httpStatus: 403, rateLimited: true, retryable: true });
    expect(r.outcomeUnknown).toBeFalsy();
  });

  it('403 dailyLimitExceeded: rate limited, not retried until the quota resets', async () => {
    expect(await gmail403('dailyLimitExceeded')).toMatchObject({ delivered: false, rateLimited: true, retryable: false });
  });

  it('403 insufficientPermissions: a genuine permission failure (not rate limited)', async () => {
    const r = await gmail403('insufficientPermissions');
    expect(r).toMatchObject({ delivered: false, httpStatus: 403, retryable: false });
    expect(r.rateLimited).toBeFalsy();
  });

  it('reads the reason from errors[] or from ErrorInfo details, and tolerates non-JSON bodies', () => {
    expect(gmailErrorReason(JSON.stringify({ error: { details: [{ '@type': 'ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED' }] } }))).toBe('RATE_LIMIT_EXCEEDED');
    expect(gmailErrorReason('<html>forbidden</html>')).toBeUndefined();
  });
});
