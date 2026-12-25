import { createHash } from 'node:crypto';
import { ProviderHttpError, resilientFetchJson } from '../core/http.js';
import type { NormalizedEmailMessage } from '../core/types.js';

const API = 'https://api.heyreach.io/api/public';
const PAGE_SIZE = 100;

interface HeyReachConversation {
  id: string;
  groupChat?: boolean;
  blockedByMe?: boolean;
  blockedByParticipant?: boolean;
  read?: boolean;
  lastMessageSender?: string | null;
  totalMessages?: number;
  linkedInAccountId: number;
  correspondentProfile?: Partial<
    Record<'profileUrl' | 'firstName' | 'lastName' | 'companyName' | 'position', string | null>
  > | null;
  messages?: Array<{ createdAt: string; body?: string | null; sender?: string | null }> | null;
}

export interface HeyReachThread {
  /** Our side wrote everything we can see. */
  onlyOurs: boolean;
  /** More messages exist than `messages` holds. */
  total: number;
  threadId: string;
  messages: NormalizedEmailMessage[];
}

async function call<T>(apiKey: string, path: string, body?: unknown): Promise<T> {
  const res = await resilientFetchJson<T>(`${API}${path}`, {
    provider: 'HEYREACH',
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    throw new ProviderHttpError({
      provider: 'HEYREACH',
      status: res.status,
      message: `HeyReach answered with an error (${res.status})`,
    });
  }
  return res.data as T;
}

/** The account is part of the id, because an answer has to name the LinkedIn profile it goes out from. */
export function splitHeyReachThreadId(threadId: string) {
  const [, account, conversationId] = /^(\d+):(.+)$/.exec(threadId) ?? [];
  return conversationId ? { linkedInAccountId: Number(account), conversationId } : null;
}

function toThread(c: HeyReachConversation): HeyReachThread {
  const threadId = `${c.linkedInAccountId}:${c.id}`;
  const person = c.correspondentProfile ?? {};
  const linkedIn = {
    profileUrl: person.profileUrl || undefined,
    firstName: person.firstName || 'LinkedIn member',
    lastName: person.lastName || undefined,
    company: person.companyName || undefined,
    jobTitle: person.position || undefined,
  };
  const seen = new Map<string, number>();
  const sorted = [...(c.messages ?? [])].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const lastOwn = sorted.map((m) => m.sender).lastIndexOf('ME');
  const messages = sorted.map((m, i): NormalizedEmailMessage => {
    const isOutbound = m.sender === 'ME';
    // HeyReach gives messages no id. The text is left out: it changes when someone edits a message.
    const base = [threadId, m.createdAt, isOutbound].join('|');
    const repeat = seen.get(base) ?? 0;
    seen.set(base, repeat + 1);
    const text = m.body?.trim();
    return {
      externalMessageId: `hr_${createHash('sha256').update(`${base}|${repeat}`).digest('hex').slice(0, 40)}`,
      externalThreadId: threadId,
      fromEmail: '',
      toEmail: '',
      subject: '',
      bodyText: text || '[A photo, file or voice message. Open it in LinkedIn.]',
      receivedAt: m.createdAt,
      isOutbound,
      // What we already answered has been read
      isUnread: !c.read && i > lastOwn,
      // Nobody can answer what they can't read
      isAutomated: !text,
      linkedIn,
    };
  });
  return {
    threadId,
    messages,
    total: c.totalMessages ?? messages.length,
    onlyOurs: c.lastMessageSender === 'ME' && messages.every((m) => m.isOutbound),
  };
}

/** One-to-one conversations with activity since `from`. */
export async function fetchHeyReachThreads(apiKey: string, from: Date): Promise<HeyReachThread[]> {
  const threads: HeyReachThread[] = [];
  let cursor: string | null = null;
  do {
    const page: { items?: HeyReachConversation[]; nextCursor?: string | null; hasNextPage?: boolean } =
      await call(apiKey, '/inbox/GetConversationsV3', {
        limit: PAGE_SIZE,
        cursor,
        from: from.toISOString(),
        filters: {},
      });
    if (!Array.isArray(page?.items)) throw new Error('HeyReach sent an answer Neqtra does not understand');
    threads.push(
      ...page.items
        .filter((c) => !c.groupChat && !c.blockedByMe && !c.blockedByParticipant)
        .map(toThread)
    );
    const next: string | null = page.hasNextPage ? (page.nextCursor ?? null) : null;
    cursor = next === cursor ? null : next;
  } while (cursor);
  return threads;
}

/** One conversation with all its messages. */
export async function fetchHeyReachThread(apiKey: string, threadId: string): Promise<HeyReachThread> {
  const { linkedInAccountId, conversationId } = splitHeyReachThreadId(threadId)!;
  return toThread({
    ...(await call<HeyReachConversation>(
      apiKey,
      `/inbox/GetChatroom/${linkedInAccountId}/${encodeURIComponent(conversationId)}`
    )),
    id: conversationId,
    linkedInAccountId,
  });
}

export function sendHeyReachMessage(apiKey: string, threadId: string, message: string) {
  return resilientFetchJson<Record<string, unknown>>(`${API}/inbox/SendMessage`, {
    provider: 'HEYREACH',
    method: 'POST',
    nonIdempotent: true,
    timeoutMs: 15_000,
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, subject: '', ...splitHeyReachThreadId(threadId) }),
  });
}
