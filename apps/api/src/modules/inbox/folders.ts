import { prisma, type Conversation, type IntentCategory, type MailFolder, type Prisma } from '@neqtra/database';
import { INTENT_GROUPS, type InboxFolder, type InboxSearchTerm } from '@neqtra/types';
import { classifyFolder, type FolderDecision, type FolderSignals } from './folder-classifier.js';

const insensitive = (value: string) => ({ contains: value, mode: 'insensitive' as const });

// `not: null` keeps SQL's NULL from swallowing rows when a term is negated
const nullable = (field: string, value: string) => ({
  AND: [{ [field]: { not: null } }, { [field]: insensitive(value) }],
});

const VISIBLE: Prisma.ConversationWhereInput = { folder: { notIn: ['SPAM', 'TRASH'] } };
const NOT_ARCHIVED: Prisma.ConversationWhereInput = { status: { not: 'ARCHIVED' } };

export function folderWhere(folder: InboxFolder): Prisma.ConversationWhereInput {
  switch (folder) {
    case 'inbox':
      return { folder: 'INBOX', ...NOT_ARCHIVED };
    case 'promotions':
      return { folder: 'PROMOTIONS', ...NOT_ARCHIVED };
    case 'marketing':
      return { folder: 'MARKETING', ...NOT_ARCHIVED };
    case 'spam':
      return { folder: 'SPAM' };
    case 'trash':
      return { folder: 'TRASH' };
    case 'archived':
      return { ...VISIBLE, status: 'ARCHIVED' };
    case 'pending_approvals':
      return {
        ...VISIBLE,
        OR: [{ status: 'AWAITING_APPROVAL' }, { approvals: { some: { status: 'PENDING' } } }],
      };
    case 'escalated':
      return { ...VISIBLE, ...NOT_ARCHIVED, priority: { in: ['HIGH', 'URGENT', 'CRITICAL'] } };
    case 'failed_sends':
      return {
        ...VISIBLE,
        messages: {
          some: { direction: 'OUTBOUND', deliveryStatus: { in: ['FAILED', 'BOUNCED'] } },
        },
      };
    case 'drafts':
      return {
        ...VISIBLE,
        messages: { some: { direction: 'OUTBOUND', deliveryStatus: 'DRAFT' } },
      };
    case 'sent':
      return {
        ...VISIBLE,
        messages: {
          some: { direction: 'OUTBOUND', deliveryStatus: { in: ['SENT', 'DELIVERED'] } },
        },
      };
    case 'all':
      return VISIBLE;
    case 'anywhere':
      return {};
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function replyWhere(state: 'needed' | 'waiting'): Prisma.ConversationWhereInput {
  const open: Prisma.ConversationWhereInput = {
    status: { notIn: ['ARCHIVED', 'RESOLVED', 'CLOSED'] },
  };
  return state === 'needed'
    ? { ...open, lastMessageDirection: 'INBOUND' }
    : { ...open, lastMessageDirection: 'OUTBOUND' };
}

export function termWhere(
  term: InboxSearchTerm,
  ctx: { userId: string; knownLabels: string[]; now?: number }
): Prisma.ConversationWhereInput {
  const now = ctx.now ?? Date.now();
  const positive = ((): Prisma.ConversationWhereInput => {
    const v = term.value;
    switch (term.kind) {
      case 'text':
        return {
          OR: [
            nullable('subject', v),
            { messages: { some: { bodyText: insensitive(v) } } },
            { contact: { OR: personWhere(v) } },
          ],
        };
      case 'from':
        return {
          contact: { OR: personWhere(v) },
          messages: { some: { direction: 'INBOUND' } },
        };
      case 'to':
        return {
          messages: {
            some: {
              direction: 'OUTBOUND',
              AND: [{ recipientAddress: { not: null } }, { recipientAddress: insensitive(v) }],
            },
          },
        };
      case 'subject':
        return nullable('subject', v);
      case 'label':
        return {
          tags: { hasSome: ctx.knownLabels.filter((l) => l.toLowerCase() === v.toLowerCase()) },
        };
      case 'folder':
        return folderWhere(v as InboxFolder);
      case 'is':
        return { unreadCount: v === 'unread' ? { gt: 0 } : 0 };
      case 'has':
        return { messages: { some: { attachments: { some: {} } } } };
      case 'after':
        return { lastMessageAt: { gte: new Date(`${v}T00:00:00.000Z`) } };
      case 'before':
        return { lastMessageAt: { lt: new Date(`${v}T00:00:00.000Z`) } };
      case 'newer':
        return { lastMessageAt: { gte: new Date(now - Number(v) * DAY_MS) } };
      case 'older':
        return { lastMessageAt: { lt: new Date(now - Number(v) * DAY_MS) } };
      case 'priority':
        return { priority: v.toUpperCase() as Prisma.EnumPriorityFilter['equals'] };
      case 'intent': {
        const group = INTENT_GROUPS[v]?.map((i) => i.toUpperCase() as IntentCategory);
        // Mail nobody sorted yet belongs to "other"
        if (v === 'other') return { OR: [{ intent: null }, { intent: { in: group } }] };
        if (group) return { AND: [{ intent: { not: null } }, { intent: { in: group } }] };
        return {
          AND: [
            { intent: { not: null } },
            { intent: v.toUpperCase() as Prisma.EnumIntentCategoryFilter['equals'] },
          ],
        };
      }
      case 'channel':
        return { channel: v };
      case 'reply':
        return replyWhere(v as 'needed' | 'waiting');
      case 'assigned':
        return v === 'me'
          ? { AND: [{ assignedToId: { not: null } }, { assignedToId: ctx.userId }] }
          : { assignedToId: null };
    }
  })();
  return term.negate ? { NOT: positive } : positive;
}

function personWhere(value: string): Prisma.ContactWhereInput[] {
  // "Jordan Lee" should match first + last name, which are separate columns
  const [first, ...rest] = value.split(/\s+/);
  return [
    { firstName: insensitive(value) },
    nullable('lastName', value),
    { email: insensitive(value) },
    nullable('company', value),
    ...(rest.length
      ? [{ AND: [{ firstName: insensitive(first) }, nullable('lastName', rest.join(' '))] }]
      : []),
  ];
}

export async function listLabels(
  workspaceId: string
): Promise<Array<{ name: string; count: number }>> {
  return prisma.$queryRaw`
    SELECT tag AS name, COUNT(DISTINCT c.id)::int AS count
    FROM "Conversation" c, unnest(c.tags) AS tag
    WHERE c."workspaceId" = ${workspaceId}::uuid AND c.folder NOT IN ('SPAM', 'TRASH')
    GROUP BY tag ORDER BY lower(tag)`;
}

const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1).toLowerCase();

const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'zoho.com', 'rediffmail.com',
]);

/** Null when the domain is shared by unrelated people, so a domain rule would be a mistake. */
export function ruleDomain(email: string): string | null {
  const domain = domainOf(email);
  return domain.includes('.') && !PUBLIC_DOMAINS.has(domain) ? domain : null;
}

async function matchRule(workspaceId: string, email: string) {
  const rules = await prisma.inboxFolderRule.findMany({
    where: {
      workspaceId,
      OR: [
        { matchType: 'SENDER', value: email.toLowerCase() },
        { matchType: 'DOMAIN', value: domainOf(email) },
      ],
    },
  });
  return rules.find((r) => r.matchType === 'SENDER') ?? rules[0] ?? null;
}

export const ruleReason = (value: string) => `Your rule for ${value}`;

/** Applies user rules first, then provider signals and heuristics. */
export async function decideFolder(
  workspaceId: string,
  contactId: string | null,
  signals: Omit<FolderSignals, 'isKnownContact'>
): Promise<FolderDecision> {
  const rule = await matchRule(workspaceId, signals.fromEmail);
  if (rule) return { folder: rule.folder, reason: ruleReason(rule.value) };

  const known = contactId
    ? await prisma.contact.findFirst({
        where: {
          id: contactId,
          OR: [
            { leads: { some: { deletedAt: null } } },
            {
              conversations: {
                some: {
                  messages: {
                    some: {
                      direction: 'OUTBOUND',
                      deliveryStatus: { in: ['SENT', 'DELIVERED'] },
                    },
                  },
                },
              },
            },
          ],
        },
        select: { id: true },
      })
    : null;
  return classifyFolder({ ...signals, isKnownContact: Boolean(known) });
}

/** Folder changes for a new inbound email on an existing thread. */
export async function refileThread(
  conversation: Pick<Conversation, 'workspaceId' | 'contactId' | 'folder' | 'folderLocked'>,
  signals: Omit<FolderSignals, 'isKnownContact'>
): Promise<{ folder?: MailFolder; folderReason?: string; folderLocked?: boolean }> {
  // A manual move sticks, except that a new reply brings a thread back from Trash
  if (conversation.folderLocked && conversation.folder !== 'TRASH') return {};
  const { folder, reason } = await decideFolder(
    conversation.workspaceId,
    conversation.contactId,
    signals
  );
  return { folder, folderReason: reason, folderLocked: false };
}
