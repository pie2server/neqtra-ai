import { secureFetch } from '../core/secure-fetch.js';
import { ProviderHttpError, resilientFetch } from '../core/http.js';
import type { ConnectionTestResult, NormalizedEmailMessage, SendEmailInput } from '../core/types.js';

/** Phase A: read-only. Sending needs a separate, explicitly approved incremental consent (Phase B). */
export const GMAIL_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
];
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/** Google's short OAuth error code (e.g. `invalid_grant`) from an error body, never the body itself. */
async function googleErrorCode(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : 'unknown_error';
}

/** Revokes a Google OAuth token (refresh or access). Never throws; reports only status and Google's error code. */
export async function revokeGoogleToken(token: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const res = await secureFetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: await googleErrorCode(res) };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}

export function buildGmailAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: string[];
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: (input.scopes ?? GMAIL_SCOPES).join(' '),
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGmailOAuthCode(input: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier?: string | null;
}) {
  const res = await secureFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      code: input.code,
      grant_type: 'authorization_code',
      ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Gmail OAuth token exchange failed (${res.status} ${await googleErrorCode(res)})`);
  }
  return (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
    token_type: string;
  };
}

export async function refreshGmailToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}) {
  const res = await secureFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      refresh_token: input.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Gmail token refresh failed (${res.status})`);
  }
  return (await res.json()) as { access_token: string; expires_in: number; scope?: string };
}

export async function testGmailConnection(accessToken: string): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const res = await secureFetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, latencyMs: Date.now() - start, error: `Gmail API HTTP ${res.status}` };
    }
    const profile = (await res.json()) as {
      emailAddress: string;
      messagesTotal?: number;
      historyId?: string;
    };
    return {
      ok: true,
      accountEmail: profile.emailAddress,
      externalAccountId: profile.emailAddress,
      latencyMs: Date.now() - start,
      metadata: { historyId: profile.historyId, messagesTotal: profile.messagesTotal },
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Gmail connection test failed',
    };
  }
}

/**
 * Constructs a valid RFC 2822 MIME message preserving In-Reply-To & References headers for threading.
 */
export function buildGmailRawMime(input: SendEmailInput): string {
  const headers = [
    ...(input.fromEmail ? [`From: ${input.fromEmail}`] : []),
    `To: ${input.to}`,
    ...(input.cc?.length ? [`Cc: ${input.cc.join(', ')}`] : []),
    ...(input.bcc?.length ? [`Bcc: ${input.bcc.join(', ')}`] : []),
    `Subject: ${input.subject}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    ...(input.references ? [`References: ${input.references}`] : []),
    'MIME-Version: 1.0',
    input.bodyHtml
      ? 'Content-Type: text/html; charset="UTF-8"'
      : 'Content-Type: text/plain; charset="UTF-8"',
  ];
  const raw = `${headers.join('\r\n')}\r\n\r\n${input.bodyHtml ?? input.bodyText}`;
  return Buffer.from(raw, 'utf8').toString('base64url');
}

/**
 * Gmail reports some throttles as 403 (developers.google.com/workspace/gmail/api/guides/handle-errors):
 * rateLimitExceeded / userRateLimitExceeded are retried with backoff; dailyLimitExceeded waits for
 * the quota to reset. None of them is a credentials problem, so none may disconnect the mailbox.
 */
const GMAIL_403_RATE_LIMITS: Record<string, boolean> = {
  rateLimitExceeded: true,
  userRateLimitExceeded: true,
  dailyLimitExceeded: false,
};

/** `error.errors[0].reason`, or the ErrorInfo `reason` in `error.details`. */
export function gmailErrorReason(body: string): string | undefined {
  try {
    const e = (JSON.parse(body) as { error?: { errors?: { reason?: string }[]; details?: { reason?: string }[] } }).error;
    return e?.errors?.find((x) => x.reason)?.reason ?? e?.details?.find((x) => x.reason)?.reason;
  } catch {
    return undefined;
  }
}

export async function sendGmailMessage(input: SendEmailInput): Promise<{
  id: string;
  threadId: string;
}> {
  const raw = buildGmailRawMime(input);
  const res = await resilientFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    provider: 'GMAIL',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw,
      ...(input.threadId ? { threadId: input.threadId } : {}),
    }),
    timeoutMs: 15_000,
    nonIdempotent: true,
  });
  if (!res.ok) {
    const body = await res.text();
    const reason = res.status === 403 ? gmailErrorReason(body) : undefined;
    throw new ProviderHttpError({
      provider: 'GMAIL',
      status: res.status,
      message: `Gmail send failed (${res.status}${reason ? ` ${reason}` : ''}): ${body.slice(0, 300)}`,
      retryAfterMs: res.headers.get('retry-after') ? Number(res.headers.get('retry-after')) * 1000 : undefined,
      ...(reason && reason in GMAIL_403_RATE_LIMITS ? { rateLimit: { retryable: GMAIL_403_RATE_LIMITS[reason] } } : {}),
    });
  }
  return (await res.json()) as { id: string; threadId: string };
}

export async function fetchGmailMessages(
  accessToken: string,
  maxResults = 10
): Promise<NormalizedEmailMessage[]> {
  const listRes = await secureFetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}&labelIds=INBOX`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!listRes.ok) {
    throw new Error(`Gmail list messages failed (${listRes.status})`);
  }
  const list = (await listRes.json()) as { messages?: Array<{ id: string; threadId: string }> };
  const results: NormalizedEmailMessage[] = [];

  for (const item of (list.messages ?? []).slice(0, maxResults)) {
    const msgRes = await secureFetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}?format=full`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!msgRes.ok) continue;
    const msg = (await msgRes.json()) as {
      id: string;
      threadId: string;
      labelIds?: string[];
      internalDate?: string;
      snippet?: string;
      payload?: {
        headers?: Array<{ name: string; value: string }>;
        body?: { data?: string };
      };
    };
    const hdr = (name: string) =>
      msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
    const fromRaw = hdr('From');
    const emailMatch = fromRaw.match(/<([^>]+)>/);
    const fromEmail = (emailMatch ? emailMatch[1] : fromRaw).trim().toLowerCase();
    const fromName = emailMatch ? fromRaw.replace(emailMatch[0], '').replace(/"/g, '').trim() : undefined;
    const bodyText = msg.payload?.body?.data
      ? Buffer.from(msg.payload.body.data, 'base64url').toString('utf8')
      : (msg.snippet ?? '');

    results.push({
      externalMessageId: msg.id,
      externalThreadId: msg.threadId,
      rfcMessageId: hdr('Message-ID') || undefined,
      fromEmail: fromEmail || 'unknown@sender.invalid',
      fromName,
      toEmail: hdr('To'),
      subject: hdr('Subject') || '(No Subject)',
      bodyText,
      receivedAt: msg.internalDate
        ? new Date(Number(msg.internalDate)).toISOString()
        : new Date().toISOString(),
      labels: msg.labelIds,
    });
  }

  return results;
}
