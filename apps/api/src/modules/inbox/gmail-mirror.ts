import { prisma, type Conversation, type Integration, type Prisma } from '@neqtra/database';
import { fetchGmailThreadLabels, type GmailChanges } from '@neqtra/integrations';

const IN_TRASH = 'Deleted in Gmail';
const IN_SPAM = 'Marked as spam in Gmail';

type Change = GmailChanges['threads'] extends Map<string, infer C> ? C : never;

/** Copies what was done in Gmail (read, archive, spam, delete) to the same threads here. */
export async function mirrorGmailThreads(
  integration: Pick<Integration, 'workspaceId'>,
  accessToken: string,
  changes: GmailChanges
): Promise<number> {
  const { workspaceId } = integration;
  let count = 0;
  if (changes.deletedIds.length) {
    const drafts = await prisma.message.deleteMany({
      where: {
        externalMessageId: { in: changes.deletedIds },
        deliveryStatus: 'DRAFT',
        conversation: { workspaceId },
      },
    });
    count += drafts.count;
  }
  for (const [threadId, change] of changes.threads) {
    const conversation = await prisma.conversation.findFirst({
      where: { workspaceId, externalThreadId: threadId },
    });
    if (!conversation) continue;
    const labels = await fetchGmailThreadLabels(accessToken, threadId);
    const data = mirrorThread(conversation, change, labels);
    if (!Object.keys(data).length) continue;
    await prisma.conversation.update({ where: { id: conversation.id }, data });
    count += 1;
  }
  return count;
}

function mirrorThread(
  conv: Conversation,
  change: Change,
  messages: string[][]
): Prisma.ConversationUpdateInput {
  const data: Prisma.ConversationUpdateInput = {};
  // Editing a draft deletes and recreates it, which says nothing about the thread
  const emails = messages.filter((labels) => !labels.includes('DRAFT'));
  const kept = emails.filter((labels) => !labels.includes('TRASH'));
  const deleted = messages.length === 0 || (emails.length > 0 && kept.length === 0);
  const spam = kept.length > 0 && kept.every((labels) => labels.includes('SPAM'));

  const move = (folder: 'INBOX' | 'SPAM' | 'TRASH', folderReason: string) =>
    Object.assign(data, { folder, folderReason, folderLocked: folder !== 'INBOX' });
  if (deleted) {
    if (change.has('TRASH') && conv.folder !== 'TRASH') move('TRASH', IN_TRASH);
  } else if (spam) {
    if (change.has('SPAM') && conv.folder !== 'SPAM') move('SPAM', IN_SPAM);
  } else if (
    // A move made here by the team is left alone
    (change.has('TRASH') && conv.folder === 'TRASH' && conv.folderReason === IN_TRASH) ||
    (change.has('SPAM') &&
      conv.folder === 'SPAM' &&
      (!conv.folderLocked || conv.folderReason === IN_SPAM))
  ) {
    move('INBOX', 'Moved back in Gmail');
  }

  if (change.has('INBOX') && !deleted && !spam) {
    const inInbox = kept.some((labels) => labels.includes('INBOX'));
    if (!inInbox && conv.status !== 'ARCHIVED') data.status = 'ARCHIVED';
    if (inInbox && conv.status === 'ARCHIVED') data.status = 'OPEN';
  }

  if (change.has('UNREAD')) {
    const unread = kept.filter((labels) => labels.includes('UNREAD')).length;
    // Reading here isn't reported to Gmail, so its count may only lower ours, or raise it on request
    const next =
      change.get('UNREAD') === 'removed'
        ? Math.min(conv.unreadCount, unread)
        : Math.max(conv.unreadCount, unread);
    if (next !== conv.unreadCount) data.unreadCount = next;
  }
  return data;
}
