import { secureFetch } from '../core/secure-fetch.js';
import { ProviderHttpError, resilientFetch } from '../core/http.js';
import type { ConnectionTestResult, NormalizedEmailMessage, SendEmailInput } from '../core/types.js';

export const OUTLOOK_SCOPES = ['offline_access', 'User.Read', 'Mail.Read', 'Mail.Send'];

export function buildOutlookAuthUrl(input: {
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
    response_mode: 'query',
    scope: (input.scopes ?? OUTLOOK_SCOPES).join(' '),
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`;
}

export async function exchangeOutlookOAuthCode(input: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier?: string | null;
}) {
  const res = await secureFetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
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
    throw new Error(`Outlook OAuth exchange failed (${res.status})`);
  }
  return (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };
}

export async function refreshOutlookToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}) {
  const res = await secureFetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      refresh_token: input.refreshToken,
      grant_type: 'refresh_token',
      scope: OUTLOOK_SCOPES.join(' '),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Outlook token refresh failed (${res.status})`);
  }
  return (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };
}

export async function testOutlookConnection(accessToken: string): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const res = await secureFetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, latencyMs: Date.now() - start, error: `Microsoft Graph HTTP ${res.status}` };
    }
    const me = (await res.json()) as {
      id: string;
      displayName?: string;
      mail?: string;
      userPrincipalName?: string;
    };
    return {
      ok: true,
      externalAccountId: me.id,
      accountName: me.displayName,
      accountEmail: me.mail ?? me.userPrincipalName,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Outlook connection test failed',
    };
  }
}

export async function fetchOutlookMessages(
  accessToken: string,
  top = 10
): Promise<NormalizedEmailMessage[]> {
  const res = await secureFetch(
    `https://graph.microsoft.com/v1.0/me/messages?$top=${top}&$select=id,conversationId,subject,from,toRecipients,bodyPreview,receivedDateTime`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!res.ok) throw new Error(`Outlook fetch messages failed (${res.status})`);
  const data = (await res.json()) as {
    value?: Array<{
      id: string;
      conversationId: string;
      subject?: string;
      from?: { emailAddress?: { address?: string; name?: string } };
      toRecipients?: Array<{ emailAddress?: { address?: string } }>;
      bodyPreview?: string;
      receivedDateTime?: string;
    }>;
  };

  return (data.value ?? []).map((m) => ({
    externalMessageId: m.id,
    externalThreadId: m.conversationId,
    fromEmail: m.from?.emailAddress?.address?.toLowerCase() ?? 'unknown@outlook.invalid',
    fromName: m.from?.emailAddress?.name,
    toEmail: m.toRecipients?.[0]?.emailAddress?.address ?? '',
    subject: m.subject ?? '(No Subject)',
    bodyText: m.bodyPreview ?? '',
    receivedAt: m.receivedDateTime ?? new Date().toISOString(),
  }));
}

export async function sendOutlookMessage(input: SendEmailInput): Promise<{
  sent: boolean;
  externalMessageId?: string;
}> {
  const res = await resilientFetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    provider: 'OUTLOOK',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        subject: input.subject,
        body: { contentType: input.bodyHtml ? 'HTML' : 'Text', content: input.bodyHtml ?? input.bodyText },
        toRecipients: [{ emailAddress: { address: input.to } }],
        ...(input.cc?.length
          ? { ccRecipients: input.cc.map((address) => ({ emailAddress: { address } })) }
          : {}),
        ...(input.bcc?.length
          ? { bccRecipients: input.bcc.map((address) => ({ emailAddress: { address } })) }
          : {}),
        ...(input.threadId ? { conversationId: input.threadId } : {}),
      },
      saveToSentItems: true,
    }),
    timeoutMs: 15_000,
    nonIdempotent: true,
  });
  if (!res.ok) {
    const errText = (await res.text()).slice(0, 300);
    throw new ProviderHttpError({
      provider: 'OUTLOOK',
      status: res.status,
      message: `Outlook sendMail failed (${res.status}): ${errText}`,
      retryAfterMs: res.headers.get('retry-after') ? Number(res.headers.get('retry-after')) * 1000 : undefined,
    });
  }
  const externalMessageId =
    res.headers.get('request-id') ?? res.headers.get('client-request-id') ?? undefined;
  return { sent: true, externalMessageId };
}
