import { ProviderHttpError, resilientFetch } from '../core/http.js';
import { secureFetch } from '../core/secure-fetch.js';
import type { ConnectionTestResult, NormalizedEmailMessage, SendEmailInput } from '../core/types.js';
import { firstAddress, readMailHeaders } from '../core/types.js';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
/** Read and send. Moving or deleting mail in Gmail is not asked for. */
export const GMAIL_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
  GMAIL_SEND_SCOPE,
];
/** Read, send and file. Grants from before the merge may hold it. */
export const GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

/** Some connections could only read. Without a saved scope it is unknown, and Gmail itself decides. */
export const gmailMaySend = (scope: string | null | undefined): boolean =>
  !scope || scope.split(/\s+/).some((s) => s === GMAIL_SEND_SCOPE || s === GMAIL_MODIFY_SCOPE);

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

export async function testGmailConnection(accessToken: string): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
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

/** Email headers are ASCII-only; anything else needs RFC 2047 encoding. */
function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value.replace(/[\r\n]+/g, ' '), 'utf8').toString('base64')}?=`;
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
    `Subject: ${encodeHeader(input.subject)}`,
    ...(input.automated
      ? ['Auto-Submitted: auto-replied', 'X-Auto-Response-Suppress: All']
      : []),
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    ...(input.references ? [`References: ${input.references}`] : []),
    'MIME-Version: 1.0',
    input.bodyHtml
      ? 'Content-Type: text/html; charset="UTF-8"'
      : 'Content-Type: text/plain; charset="UTF-8"',
  ];
  const raw = `${headers.map((h) => h.replace(/[\r\n]+/g, ' ')).join('\r\n')}\r\n\r\n${input.bodyHtml ?? input.bodyText}`;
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

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

/** Most emails are multipart, so the readable text sits in a nested text/plain part. */
function findPlainText(part?: GmailPart): string | undefined {
  if (!part) return undefined;
  if (part.body?.data && (part.mimeType ?? 'text/plain') === 'text/plain') {
    return Buffer.from(part.body.data, 'base64url').toString('utf8');
  }
  for (const child of part.parts ?? []) {
    const text = findPlainText(child);
    if (text) return text;
  }
  return undefined;
}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailError extends Error {
  constructor(
    what: string,
    readonly status: number,
    /** Gmail also uses 403 for "too many requests". */
    readonly rateLimited: boolean
  ) {
    super(`Gmail ${what} request failed (${status})`);
    this.name = 'GmailError';
  }
}

/** Null when the item no longer exists. */
async function callGmail<T>(accessToken: string, path: string, body?: object): Promise<T | null> {
  const res = await fetch(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new GmailError(path.split(/[/?]/)[0], res.status, /rateLimit|quota/i.test(detail));
  }
  return (await res.json()) as T;
}

export type GmailThreadAction = 'read' | 'archive' | 'inbox' | 'spam' | 'trash';

const LABEL_CHANGES = {
  read: { removeLabelIds: ['UNREAD'] },
  archive: { removeLabelIds: ['INBOX'] },
  inbox: { addLabelIds: ['INBOX'], removeLabelIds: ['SPAM'] },
  spam: { addLabelIds: ['SPAM'], removeLabelIds: ['INBOX'] },
};

/** Applies one action to a whole thread. Nothing is ever erased: `trash` can be undone for 30 days. */
export async function changeGmailThread(
  accessToken: string,
  threadId: string,
  action: GmailThreadAction
): Promise<void> {
  const thread = `threads/${encodeURIComponent(threadId)}`;
  if (action === 'trash') {
    await callGmail(accessToken, `${thread}/trash`, {});
    return;
  }
  if (action === 'inbox') await callGmail(accessToken, `${thread}/untrash`, {});
  await callGmail(accessToken, `${thread}/modify`, LABEL_CHANGES[action]);
}

/** Marks the current point in the mailbox, to ask for changes since then. */
export async function getGmailCursor(accessToken: string): Promise<string | null> {
  return (await callGmail<{ historyId?: string }>(accessToken, 'profile'))?.historyId ?? null;
}

export async function fetchGmailMessages(
  accessToken: string,
  maxResults = 10,
  /** Drops ids that are already imported, to avoid downloading them again. */
  filterNew: (ids: string[]) => Promise<string[]> = async (ids) => ids
): Promise<NormalizedEmailMessage[]> {
  const list = await callGmail<{ messages?: Array<{ id: string }> }>(
    accessToken,
    `messages?maxResults=${maxResults}&includeSpamTrash=true`
  );
  const ids = await filterNew((list?.messages ?? []).map((m) => m.id));
  return downloadGmailMessages(accessToken, ids.slice(0, maxResults));
}

export async function downloadGmailMessages(
  accessToken: string,
  ids: string[]
): Promise<NormalizedEmailMessage[]> {
  const results: NormalizedEmailMessage[] = [];
  for (const id of ids) {
    const msg = await callGmail<GmailMessage>(accessToken, `messages/${id}?format=full`);
    if (msg) results.push(normalizeGmailMessage(msg));
  }
  return results;
}

const WATCHED_LABELS = ['UNREAD', 'INBOX', 'TRASH', 'SPAM'] as const;
export type WatchedLabel = (typeof WATCHED_LABELS)[number];

export interface GmailChanges {
  cursor: string;
  addedIds: string[];
  deletedIds: string[];
  /** Per thread, the watched labels that changed and whether each was last added or removed. */
  threads: Map<string, Map<WatchedLabel, 'added' | 'removed'>>;
}

/** Everything that happened since the cursor. Null when Gmail no longer remembers that far back. */
export async function fetchGmailChanges(
  accessToken: string,
  since: string
): Promise<GmailChanges | null> {
  type Ref = { message: { id: string; threadId: string }; labelIds?: string[] };
  const added = new Set<string>();
  const deleted = new Set<string>();
  const threads: GmailChanges['threads'] = new Map();
  const note = (threadId: string, label: WatchedLabel, change: 'added' | 'removed') =>
    threads.set(threadId, (threads.get(threadId) ?? new Map()).set(label, change));

  let cursor = since;
  let pageToken: string | undefined;
  do {
    const page = await callGmail<{
      historyId?: string;
      nextPageToken?: string;
      history?: Array<{
        messagesAdded?: Ref[];
        messagesDeleted?: Ref[];
        labelsAdded?: Ref[];
        labelsRemoved?: Ref[];
      }>;
    }>(
      accessToken,
      `history?startHistoryId=${since}&maxResults=500${pageToken ? `&pageToken=${pageToken}` : ''}`
    );
    if (!page) return null;
    for (const entry of page.history ?? []) {
      for (const { message } of entry.messagesAdded ?? []) added.add(message.id);
      for (const { message } of entry.messagesDeleted ?? []) {
        added.delete(message.id);
        deleted.add(message.id);
        note(message.threadId, 'TRASH', 'added');
      }
      for (const [refs, change] of [
        [entry.labelsAdded, 'added'],
        [entry.labelsRemoved, 'removed'],
      ] as const) {
        for (const { message, labelIds = [] } of refs ?? []) {
          for (const label of WATCHED_LABELS) {
            if (labelIds.includes(label)) note(message.threadId, label, change);
          }
        }
      }
    }
    cursor = page.historyId ?? cursor;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { cursor, addedIds: [...added], deletedIds: [...deleted], threads };
}

/** The labels of each message in a thread; empty when the thread was deleted for good. */
export async function fetchGmailThreadLabels(
  accessToken: string,
  threadId: string
): Promise<string[][]> {
  const thread = await callGmail<{ messages?: Array<{ labelIds?: string[] }> }>(
    accessToken,
    `threads/${threadId}?format=minimal`
  );
  return (thread?.messages ?? []).map((m) => m.labelIds ?? []);
}

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: { headers?: Array<{ name: string; value: string }> } & GmailPart;
}

function normalizeGmailMessage(msg: GmailMessage): NormalizedEmailMessage {
  const hdr = (name: string) =>
    msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
  const fromRaw = hdr('From');
  const emailMatch = fromRaw.match(/<([^>]+)>/);
  const fromEmail = (emailMatch ? emailMatch[1] : fromRaw).trim().toLowerCase();
  const fromName = emailMatch ? fromRaw.replace(emailMatch[0], '').replace(/"/g, '').trim() : undefined;
  const bodyText = findPlainText(msg.payload) ?? msg.snippet ?? '';
  const labels = new Set(msg.labelIds ?? []);
  const isDraft = labels.has('DRAFT');
  const isOutbound = isDraft || labels.has('SENT');

  return {
    externalMessageId: msg.id,
    externalThreadId: msg.threadId,
    rfcMessageId: hdr('Message-ID') || undefined,
    fromEmail: fromEmail || 'unknown@sender.invalid',
    fromName,
    toEmail: firstAddress(hdr('To')),
    subject: hdr('Subject') || '(No Subject)',
    bodyText,
    receivedAt: msg.internalDate
      ? new Date(Number(msg.internalDate)).toISOString()
      : new Date().toISOString(),
    labels: msg.labelIds,
    providerFolder: labels.has('SPAM')
      ? 'spam'
      : labels.has('TRASH')
        ? 'trash'
        : labels.has('CATEGORY_PROMOTIONS')
          ? 'promotions'
          : 'other',
    isOutbound,
    isDraft,
    isUnread: labels.has('UNREAD'),
    isArchived:
      !isOutbound && !labels.has('INBOX') && !labels.has('SPAM') && !labels.has('TRASH'),
    ...readMailHeaders(hdr),
  };
}
