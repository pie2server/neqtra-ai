/**
 * Unified Inbox search language, shared by the API (to query) and the web app (to show
 * how a search was understood). Accepts operators (`from:acme -in:promotions`) and a few
 * plain-English phrases (`unread from acme last 7 days`). Quoted text is always literal.
 */
export const INBOX_FOLDERS = [
  'inbox',
  'all',
  'pending_approvals',
  'escalated',
  'failed_sends',
  'drafts',
  'sent',
  'archived',
  'promotions',
  'marketing',
  'spam',
  'trash',
  'anywhere',
] as const;
export type InboxFolder = (typeof INBOX_FOLDERS)[number];

export type InboxTermKind =
  | 'text'
  | 'from'
  | 'to'
  | 'subject'
  | 'label'
  | 'folder'
  | 'is'
  | 'has'
  | 'after'
  | 'before'
  | 'newer'
  | 'older'
  | 'priority'
  | 'intent'
  | 'channel'
  | 'reply'
  | 'assigned';

export interface InboxSearchTerm {
  kind: InboxTermKind;
  value: string;
  negate: boolean;
}

const FOLDER_ALIASES: Record<string, InboxFolder> = {
  archive: 'archived',
  draft: 'drafts',
  promotion: 'promotions',
  promo: 'promotions',
  promos: 'promotions',
  newsletters: 'marketing',
  junk: 'spam',
  bin: 'trash',
  deleted: 'trash',
  failed: 'failed_sends',
  approvals: 'pending_approvals',
  pending: 'pending_approvals',
  any: 'anywhere',
};

const PRIORITIES = ['low', 'medium', 'high', 'urgent', 'critical'];
const CHANNELS = ['email', 'linkedin', 'whatsapp', 'webhook'];
const INTENTS = [
  'interested',
  'not_interested',
  'requesting_pricing',
  'requesting_info',
  'meeting_request',
  'follow_up_later',
  'out_of_office',
  'unsubscribe',
  'complaint',
  'existing_customer',
  'partnership_inquiry',
  'technical_question',
  'unknown',
];
/** Broader groups: `intent:positive` finds every kind of good reply. */
export const INTENT_GROUPS: Record<string, readonly string[]> = {
  positive: [
    'interested',
    'meeting_request',
    'requesting_pricing',
    'requesting_info',
    'technical_question',
    'partnership_inquiry',
    'existing_customer',
  ],
  negative: ['not_interested', 'unsubscribe', 'complaint'],
  automated: ['out_of_office'],
  other: ['follow_up_later', 'unknown'],
};
const INTENT_ALIASES: Record<string, string> = {
  pricing: 'requesting_pricing',
  info: 'requesting_info',
  meeting: 'meeting_request',
  ooo: 'out_of_office',
  partnership: 'partnership_inquiry',
};

const UNIT_DAYS: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };

function toDays(value: string): string | null {
  const m = /^(\d{1,4})([dwmy])$/.exec(value);
  if (!m || Number(m[1]) === 0) return null;
  return String(Number(m[1]) * UNIT_DAYS[m[2]]);
}

function toDate(value: string): string | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  // Rejects overflow such as 2026-02-31
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

/** Returns the normalised term, or null when the operator/value isn't recognised. */
function operatorTerm(key: string, raw: string): Omit<InboxSearchTerm, 'negate'> | null {
  const value = raw.trim();
  if (!value) return null;
  const v = value.toLowerCase();
  const slug = v.replace(/[\s-]+/g, '_');
  const oneOf = (kind: InboxTermKind, allowed: readonly string[], candidate: string) =>
    allowed.includes(candidate) ? { kind, value: candidate } : null;

  switch (key) {
    case 'from':
    case 'to':
    case 'subject':
      return { kind: key, value };
    case 'label':
    case 'tag':
      return { kind: 'label', value };
    case 'in':
    case 'folder':
      return oneOf('folder', INBOX_FOLDERS, FOLDER_ALIASES[slug] ?? slug);
    case 'is':
      if (slug === 'archived') return { kind: 'folder', value: 'archived' };
      return oneOf('is', ['unread', 'read'], slug);
    case 'has':
      return /^attachments?$/.test(v) ? { kind: 'has', value: 'attachment' } : null;
    case 'after':
    case 'before': {
      const date = toDate(v);
      return date ? { kind: key, value: date } : null;
    }
    case 'newer':
    case 'newer_than': {
      const days = toDays(v);
      return days ? { kind: 'newer', value: days } : null;
    }
    case 'older':
    case 'older_than': {
      const days = toDays(v);
      return days ? { kind: 'older', value: days } : null;
    }
    case 'priority':
      return oneOf('priority', PRIORITIES, slug);
    case 'intent':
      return oneOf('intent', [...INTENTS, ...Object.keys(INTENT_GROUPS)], INTENT_ALIASES[slug] ?? slug);
    case 'channel':
      return oneOf('channel', CHANNELS, slug);
    case 'reply':
      return oneOf('reply', ['needed', 'waiting'], slug);
    case 'assigned':
      return oneOf('assigned', ['me', 'nobody'], slug === 'none' ? 'nobody' : slug);
    default:
      return null;
  }
}

/** Plain-English phrases rewritten to operators. Order matters: longest first. */
const PHRASES: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  [/\b(?:needs?|awaiting)\s+(?:a\s+|my\s+)?reply\b/gi, 'reply:needed'],
  [/\bwaiting\s+(?:on|for)\s+(?:the\s+)?(?:lead|customer)\b/gi, 'reply:waiting'],
  [
    /\b(?:in\s+the\s+|from\s+the\s+)?(?:last|past)\s+(\d{1,3})\s+(day|week|month)s?\b/gi,
    (_m, n, unit) => `newer:${n}${unit[0].toLowerCase()}`,
  ],
  [/\b(?:from\s+)?(?:(?:the\s+)?(?:last|past)|this)\s+week\b/gi, 'newer:1w'],
  [/\b(?:from\s+)?(?:(?:the\s+)?(?:last|past)|this)\s+month\b/gi, 'newer:1m'],
  [/\b(?:from\s+)?today\b/gi, 'newer:1d'],
  [/\b(?:with|has)\s+(?:an?\s+)?attachments?\b/gi, 'has:attachment'],
  [
    /\b(high|urgent|low|medium)\s+priority\b/gi,
    (_m, level) => `priority:${level.toLowerCase()}`,
  ],
  [/\bassigned\s+to\s+me\b/gi, 'assigned:me'],
  [/\bunassigned\b/gi, 'assigned:nobody'],
  [
    /\bin\s+(?:the\s+)?(inbox|spam|junk|trash|promotions|marketing|archive|sent|drafts)\b/gi,
    (_m, folder) => `in:${folder.toLowerCase()}`,
  ],
  [/(^|\s)unread(?=\s|$)/gi, '$1is:unread'],
  [/(^|\s)from\s+(?![a-z_]+:)([^\s"]+)/gi, '$1from:$2'],
];

function rewritePhrases(query: string): string {
  // Split on quoted segments (with any operator prefix) so quoted text is never rewritten
  return query
    .split(/(-?(?:[a-z_]+:)?"[^"]*")/i)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : PHRASES.reduce((acc, [re, to]) => acc.replace(re, to as string), part)
    )
    .join('');
}

export function parseInboxQuery(query: string): InboxSearchTerm[] {
  const terms: InboxSearchTerm[] = [];
  const re = /(-?)(?:([a-z_]+):)?(?:"([^"]*)"|(\S+))/gi;
  for (const m of rewritePhrases(query.slice(0, 500)).matchAll(re)) {
    const [, minus, key, quoted, bare] = m;
    const value = quoted ?? bare;
    const negate = minus === '-';
    const term = key ? operatorTerm(key.toLowerCase(), value) : null;
    if (term) {
      terms.push({ ...term, negate });
    } else {
      // Unknown operators (and things like URLs) are searched as ordinary text
      const text = (key ? `${key}:${value}` : value).trim();
      if (text && text !== '-') terms.push({ kind: 'text', value: text, negate });
    }
    if (terms.length >= 20) break;
  }
  return terms;
}

const OPERATOR: Partial<Record<InboxTermKind, string>> = { folder: 'in' };

export function formatInboxQuery(terms: InboxSearchTerm[]): string {
  return terms
    .map(({ kind, value, negate }) => {
      const v = kind === 'newer' || kind === 'older' ? `${value}d` : value;
      // Text is always quoted so it can't be re-read as a phrase or operator
      const needsQuotes = kind === 'text' ? !/^[\w@.]+$/.test(v) || rewritePhrases(v) !== v : /\s/.test(v);
      const body = needsQuotes ? `"${v}"` : v;
      return `${negate ? '-' : ''}${kind === 'text' ? '' : `${OPERATOR[kind] ?? kind}:`}${body}`;
    })
    .join(' ');
}

export function describeInboxTerm({ kind, value, negate }: InboxSearchTerm): string {
  const nice = value.replace(/_/g, ' ');
  const text = (() => {
    switch (kind) {
      case 'text':
        return `“${value}”`;
      case 'folder':
        return `In ${nice}`;
      case 'is':
        return value === 'unread' ? 'Unread' : 'Read';
      case 'has':
        return 'Has attachment';
      case 'newer':
        return value === '1' ? 'Last 24 hours' : `Last ${value} days`;
      case 'older':
        return `Older than ${value} days`;
      case 'reply':
        return value === 'needed' ? 'Needs reply' : 'Waiting on lead';
      case 'assigned':
        return value === 'me' ? 'Assigned to me' : 'Unassigned';
      default:
        return `${kind[0].toUpperCase()}${kind.slice(1)}: ${nice}`;
    }
  })();
  return negate ? `Not: ${text}` : text;
}
