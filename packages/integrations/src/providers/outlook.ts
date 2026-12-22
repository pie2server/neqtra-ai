import { ProviderHttpError, resilientFetch } from '../core/http.js';
import type { ConnectionTestResult, NormalizedEmailMessage, SendEmailInput } from '../core/types.js';
import { readMailHeaders } from '../core/types.js';

export async function testOutlookConnection(accessToken: string): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const res = await fetch('https://graph.microsoft.com/v1.0/me', {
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

const OUTLOOK_FOLDERS = ['junkemail', 'deleteditems', 'sentitems', 'archive'] as const;

/** Graph messages only carry an opaque folder id, so resolve the well-known ones first. */
async function resolveOutlookFolders(accessToken: string): Promise<Map<string, string>> {
  const entries = await Promise.all(
    OUTLOOK_FOLDERS.map(async (name) => {
      const res = await fetch(`https://graph.microsoft.com/v1.0/me/mailFolders/${name}?$select=id`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      // Some mailboxes have no Archive folder; any other failure would misfile mail
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Outlook folder lookup failed (${res.status})`);
      return [((await res.json()) as { id: string }).id, name] as const;
    })
  );
  return new Map(entries.filter((e) => e !== null));
}

export async function fetchOutlookMessages(
  accessToken: string,
  top = 10
): Promise<NormalizedEmailMessage[]> {
  const folders = await resolveOutlookFolders(accessToken);
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/messages?$top=${top}&$select=id,conversationId,subject,from,toRecipients,bodyPreview,receivedDateTime,parentFolderId,isRead,isDraft,internetMessageHeaders`,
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
      parentFolderId?: string;
      isRead?: boolean;
      isDraft?: boolean;
      internetMessageHeaders?: Array<{ name: string; value: string }>;
    }>;
  };

  return (data.value ?? []).map((m) => {
    const folder = folders.get(m.parentFolderId ?? '');
    const hdr = (name: string) =>
      m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ??
      '';
    return {
    externalMessageId: m.id,
    externalThreadId: m.conversationId,
    fromEmail: m.from?.emailAddress?.address?.toLowerCase() ?? 'unknown@outlook.invalid',
    fromName: m.from?.emailAddress?.name,
    toEmail: m.toRecipients?.[0]?.emailAddress?.address?.toLowerCase() ?? '',
    subject: m.subject ?? '(No Subject)',
    bodyText: m.bodyPreview ?? '',
    receivedAt: m.receivedDateTime ?? new Date().toISOString(),
    providerFolder:
      folder === 'junkemail' ? 'spam' : folder === 'deleteditems' ? 'trash' : 'other',
    isOutbound: Boolean(m.isDraft) || folder === 'sentitems',
    isDraft: m.isDraft,
    isUnread: m.isRead === false,
    isArchived: folder === 'archive',
    ...readMailHeaders(hdr),
    };
  });
}

export async function sendOutlookMessage(input: SendEmailInput): Promise<{
  sent: boolean;
  externalMessageId?: string;
}> {
  const message = {
    body: { contentType: input.bodyHtml ? 'HTML' : 'Text', content: input.bodyHtml ?? input.bodyText },
    ...(input.automated
      ? { internetMessageHeaders: [{ name: 'X-Auto-Response-Suppress', value: 'All' }] }
      : {}),
  };
  // The reply endpoint keeps the thread and addresses the original sender
  const res = await resilientFetch(
    input.replyToMessageId
      ? `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(input.replyToMessageId)}/reply`
      : 'https://graph.microsoft.com/v1.0/me/sendMail',
    {
      provider: 'OUTLOOK',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        input.replyToMessageId
          ? { message }
          : {
              message: {
                ...message,
                subject: input.subject,
                toRecipients: [{ emailAddress: { address: input.to } }],
                ...(input.cc?.length
                  ? { ccRecipients: input.cc.map((address) => ({ emailAddress: { address } })) }
                  : {}),
                ...(input.bcc?.length
                  ? { bccRecipients: input.bcc.map((address) => ({ emailAddress: { address } })) }
                  : {}),
              },
              saveToSentItems: true,
            }
      ),
      timeoutMs: 15_000,
      nonIdempotent: true,
    }
  );
  if (!res.ok) {
    const retryAfter = res.headers.get('retry-after');
    throw new ProviderHttpError({
      provider: 'OUTLOOK',
      status: res.status,
      message: `Outlook send failed (${res.status}): ${(await res.text()).slice(0, 300)}`,
      retryAfterMs: retryAfter ? Number(retryAfter) * 1000 : undefined,
    });
  }
  return { sent: true, externalMessageId: res.headers.get('request-id') ?? undefined };
}
