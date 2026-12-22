import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setOutboundTransportForTests, type OutboundTransport } from './core/secure-fetch.js';
import { buildAuthorizationUrl, exchangeOAuthCode, OAUTH_PROVIDERS } from './core/oauth.js';
import { GMAIL_SCOPES, revokeGoogleToken } from './providers/gmail.js';

const calls: Array<{ url: string; body: string }> = [];
function respond(status: number, body: unknown): OutboundTransport {
  return async (url, _method, _headers, reqBody) => {
    calls.push({ url: url.toString(), body: reqBody ? reqBody.toString() : '' });
    return { status, statusText: '', headers: new Headers({ 'content-type': 'application/json' }), body: Buffer.from(JSON.stringify(body)) };
  };
}
beforeEach(() => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'c');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret-value');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setOutboundTransportForTests(null);
  calls.length = 0;
});

const READ_ONLY = ['openid', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/gmail.readonly'];

describe('S-3 Gmail requests read-only scopes', () => {
  it('the default and sign-in scopes are exactly openid, userinfo.email and gmail.readonly', () => {
    expect(GMAIL_SCOPES).toEqual(READ_ONLY);
    expect(OAUTH_PROVIDERS.GMAIL.scopes).toEqual(READ_ONLY);
  });
  it('the authorization URL carries no send scope', () => {
    const url = new URL(buildAuthorizationUrl('GMAIL', { redirectUri: 'http://localhost:4000/cb', state: 's', codeChallenge: 'x' }));
    expect(url.searchParams.get('scope')!.split(' ')).toEqual(READ_ONLY);
    expect(url.searchParams.get('scope')).not.toMatch(/gmail\.(send|modify)/);
  });
});

describe('S-4 Google error text never reaches the error message', () => {
  it('a failed exchange reports only the status and Google\'s short error code', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'invalid_grant', error_description: 'SENSITIVE detail from Google body' }, { status: 400 }));
    const err = await exchangeOAuthCode('GMAIL', { redirectUri: 'r', code: 'the-code' }).catch((e: Error) => e);
    expect((err as Error).message).toBe('Sign-in was not accepted: invalid_grant');
    expect((err as Error).message).not.toMatch(/SENSITIVE|secret-value|the-code/);
  });
  it('a non-JSON or odd error body becomes the HTTP status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: { nested: 'object with <html>' } }, { status: 500 }));
    const err = await exchangeOAuthCode('GMAIL', { redirectUri: 'r', code: 'k' }).catch((e: Error) => e);
    expect((err as Error).message).toBe('Sign-in was not accepted: HTTP 500');
  });
});

describe('S-5 revokeGoogleToken', () => {
  it('posts the token to Google\'s revoke endpoint', async () => {
    setOutboundTransportForTests(respond(200, {}));
    expect(await revokeGoogleToken('tok-123')).toEqual({ ok: true, status: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/revoke');
    expect(new URLSearchParams(calls[0].body).get('token')).toBe('tok-123');
  });
  it('reports a refusal with the short code and never throws', async () => {
    setOutboundTransportForTests(respond(400, { error: 'invalid_token' }));
    expect(await revokeGoogleToken('t')).toEqual({ ok: false, status: 400, error: 'invalid_token' });
  });
  it('a network failure is reported, not thrown', async () => {
    setOutboundTransportForTests(async () => {
      throw new Error('ECONNRESET');
    });
    expect(await revokeGoogleToken('t')).toEqual({ ok: false, error: 'network_error' });
  });
});
