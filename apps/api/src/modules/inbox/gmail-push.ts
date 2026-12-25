import { prisma, type MailFolder } from '@neqtra/database';
import { changeGmailThread, GmailError, type GmailThreadAction } from '@neqtra/integrations';
import { getAccessToken } from '../../lib/integration-auth.js';
import { logger } from '../../lib/logger.js';

const JOB_TYPE = 'mailbox_change';
const MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

const flushing = new Map<string, Promise<void>>();

/** Whether this Gmail sign-in allows changing emails. Older ones only allowed reading and sending. */
export const allowsChanges = (tokens: Array<{ scope: string | null }>) =>
  tokens.some((t) => t.scope?.split(' ').includes(MODIFY_SCOPE));

/** The Gmail action for filing a thread somewhere else. Categories exist only in Neqtra. */
export function actionForMove(
  from: { folder: MailFolder; status: string },
  to: MailFolder
): GmailThreadAction | null {
  if (to === 'TRASH') return 'trash';
  if (to === 'SPAM') return 'spam';
  const wasAway = ['TRASH', 'SPAM'].includes(from.folder) || from.status === 'ARCHIVED';
  return wasAway ? 'inbox' : null;
}

/**
 * Repeats in Gmail what a person just did here. Changes are saved first and sent in order, so one
 * made while Gmail is unreachable is sent later. Call it before deleting the conversations.
 */
export async function pushToGmail(conversationIds: string[], action: GmailThreadAction) {
  const messages = await prisma.message.findMany({
    where: {
      conversationId: { in: conversationIds },
      externalMessageId: { not: null },
      conversation: { externalThreadId: { not: null } },
    },
    select: { id: true, conversation: { select: { externalThreadId: true } } },
  });
  const mappings = await prisma.externalRecordMapping.findMany({
    where: {
      entityType: 'message',
      provider: 'GMAIL',
      internalId: { in: messages.map((m) => m.id) },
    },
    select: { internalId: true, integrationId: true },
  });
  const mailboxes = await prisma.integration.findMany({
    where: { id: { in: mappings.map((m) => m.integrationId) }, provider: 'GMAIL' },
    include: { oauthTokens: { select: { scope: true } } },
  });
  const threadOf = new Map(messages.map((m) => [m.id, m.conversation.externalThreadId!]));

  for (const mailbox of mailboxes) {
    if (!allowsChanges(mailbox.oauthTokens)) continue;
    const threadIds = new Set(
      mappings
        .filter((m) => m.integrationId === mailbox.id)
        .map((m) => threadOf.get(m.internalId)!)
    );
    await prisma.integrationSyncJob.createMany({
      data: [...threadIds].map((threadId) => ({
        organizationId: mailbox.organizationId,
        workspaceId: mailbox.workspaceId,
        integrationId: mailbox.id,
        provider: mailbox.provider,
        jobType: JOB_TYPE,
        summary: { threadId, action },
      })),
    });
    // Not awaited, so the screen responds at once. A failure is retried by the next mailbox check.
    void flushGmailChanges(mailbox.id).catch((err) =>
      logger.warn({ err, integrationId: mailbox.id }, 'Gmail change postponed')
    );
  }
}

/** Sends waiting changes, oldest first. Throws when Gmail can't be reached; they stay queued. */
export function flushGmailChanges(integrationId: string): Promise<void> {
  // One at a time per mailbox, so that a delete and its undo can't overtake each other
  const run = (flushing.get(integrationId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => sendChanges(integrationId));
  flushing.set(integrationId, run);
  return run.finally(() => {
    if (flushing.get(integrationId) === run) flushing.delete(integrationId);
  });
}

async function sendChanges(integrationId: string) {
  const jobs = await prisma.integrationSyncJob.findMany({
    where: { integrationId, jobType: JOB_TYPE },
    orderBy: { createdAt: 'asc' },
  });
  if (!jobs.length) return;
  const accessToken = await getAccessToken(integrationId);
  for (const job of jobs) {
    const { threadId, action } = job.summary as { threadId: string; action: GmailThreadAction };
    try {
      await changeGmailThread(accessToken, threadId, action);
    } catch (err) {
      // Refused for good, so trying again would only block the changes behind it
      const refused = err instanceof GmailError && [400, 403].includes(err.status);
      if (!refused || err.rateLimited) throw err;
      logger.error({ err, integrationId, action }, 'Gmail refused a change');
    }
    await prisma.integrationSyncJob.deleteMany({ where: { id: job.id } });
  }
}
