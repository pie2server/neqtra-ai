import { prisma, type Integration } from '@neqtra/database';
import {
  downloadGmailMessages,
  fetchGmailChanges,
  fetchHeyReachThread,
  fetchHeyReachThreads,
  fetchGmailMessages,
  fetchOutlookMessages,
  getGmailCursor,
  ProviderHttpError,
  type GmailChanges,
  type NormalizedEmailMessage,
} from '@neqtra/integrations';
import { logger } from '../../lib/logger.js';
import { getAccessToken, getStoredApiKey } from '../../lib/integration-auth.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers, notifyNewEmails, resolveNotifications } from '../notifications/notify.js';
import { autoReplyToAll } from './auto-reply.js';
import { mirrorGmailThreads } from './gmail-mirror.js';
import { flushGmailChanges } from './gmail-push.js';
import { ingestEmail, type IngestedEmail } from './ingest.js';

const SYNC_SIZE = 50;
/** Gmail only reports what changed, so it can be asked often. Outlook sends its latest emails. */
const CHECK_EVERY_MS = { GMAIL: 5_000, OUTLOOK: 30_000, HEYREACH: 60_000 };
/** Accounts whose conversations are kept up to date here. */
export const INBOX_PROVIDERS = Object.keys(CHECK_EVERY_MS) as Array<keyof typeof CHECK_EVERY_MS>;
const HEYREACH_FIRST_IMPORT_MS = 7 * 24 * 60 * 60_000;
const MAX_BACKOFF_MS = 60_000;
/** With the growing pauses in between, this is about ten minutes without mail. */
const FAILURES_BEFORE_ALERT = 10;
/** A reply sent from here shows up at the provider before we have saved it ourselves. */
const OWN_SEND_GRACE_MS = 10_000;
/** Mail can show up a little after the time it carries. */
const LATE_MAIL_MS = 10 * 60_000;

const running = new Map<string, Promise<SyncResult>>();
const schedule = new Map<string, { at: number; failures: number }>();

export interface SyncResult {
  syncedCount: number;
  /** New customer emails, oldest first. */
  inbound: IngestedEmail[];
}

/** Imports new mail. A second caller for the same mailbox joins the run in progress. */
export function syncMailbox(integrationId: string): Promise<SyncResult> {
  const active = running.get(integrationId);
  // The first caller handles the new mail, so joiners must not answer it again
  if (active) return active.then(({ syncedCount }) => ({ syncedCount, inbound: [] }));
  const run = doSync(integrationId).finally(() => running.delete(integrationId));
  running.set(integrationId, run);
  return run;
}

async function doSync(integrationId: string): Promise<SyncResult> {
  const integration = await prisma.integration.findUniqueOrThrow({ where: { id: integrationId } });
  const result: SyncResult = { syncedCount: 0, inbound: [] };
  if (!INBOX_PROVIDERS.includes(integration.provider as never)) return result;

  const linkedIn = integration.provider === 'HEYREACH';
  const accessToken = linkedIn ? '' : await getAccessToken(integration.id);
  // First, so that Gmail's older state can't undo something that was just done here
  await flushGmailChanges(integration.id);
  const { messages, cursor, changes } = linkedIn
    ? await readHeyReach(integration)
    : integration.provider === 'GMAIL'
      ? await readGmail(integration, accessToken)
      : {
          messages: await fetchOutlookMessages(accessToken, SYNC_SIZE),
          cursor: null,
          changes: null,
        };

  // Threads must be rebuilt oldest first
  messages.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  let postponed = false;
  for (const msg of messages) {
    const justSent =
      msg.isOutbound &&
      !msg.isDraft &&
      Date.now() - Date.parse(msg.receivedAt) < OWN_SEND_GRACE_MS;
    if (justSent) {
      postponed = true;
      continue;
    }
    const ingested = await ingestEmail(integration, msg);
    if (!ingested) continue;
    result.syncedCount += 1;
    if (!msg.isOutbound) {
      // The first LinkedIn import covers days of messages. Those are shown, not answered.
      if (!linkedIn || ingested.receivedAt.getTime() > integration.createdAt.getTime() - LATE_MAIL_MS) {
        result.inbound.push(ingested);
      }
    } else if (!msg.isDraft) await dropAnsweredDrafts(ingested);
  }
  const mirrored = changes ? await mirrorGmailThreads(integration, accessToken, changes) : 0;

  // The cursor only moves once everything before it is handled, so nothing is ever skipped
  if (cursor && !postponed) {
    const state = { cursor, lastSyncedAt: new Date() };
    await prisma.integrationSyncState.upsert({
      where: { integrationId_resourceType: { integrationId, resourceType: 'messages' } },
      update: state,
      create: {
        ...state,
        integrationId,
        resourceType: 'messages',
        organizationId: integration.organizationId,
        workspaceId: integration.workspaceId,
      },
    });
  }
  await prisma.integration.update({
    where: { id: integration.id },
    data: { lastSyncedAt: new Date(), lastError: null },
  });
  // The first import brings in old mail, which is no news
  if (integration.lastSyncedAt) {
    const since = integration.lastSyncedAt.getTime() - LATE_MAIL_MS;
    const fresh = result.inbound.filter((e) => e.receivedAt.getTime() > since);
    await notifyNewEmails(fresh).catch((err) =>
      logger.error({ err, integrationId }, 'New email notification failed')
    );
  }
  if (result.syncedCount || mirrored) {
    realtimeBus.emit(
      integration.organizationId,
      result.syncedCount ? 'message.created' : 'conversation.updated',
      { synced: result.syncedCount, mirrored },
      integration.workspaceId
    );
  }
  return result;
}

async function readHeyReach(integration: Integration) {
  const { id: integrationId, workspaceId } = integration;
  const apiKey = await getStoredApiKey(integrationId);
  const state = await prisma.integrationSyncState.findUnique({
    where: { integrationId_resourceType: { integrationId, resourceType: 'messages' } },
  });
  const startedAt = Date.now();
  const from = state?.cursor ? Date.parse(state.cursor) : startedAt - HEYREACH_FIRST_IMPORT_MS;
  const messages: NormalizedEmailMessage[] = [];
  try {
    for (const thread of await fetchHeyReachThreads(apiKey, new Date(from))) {
      const known = await prisma.conversation.findFirst({
        where: { workspaceId, externalThreadId: thread.threadId },
        select: { _count: { select: { messages: { where: { deliveryStatus: { not: 'FAILED' } } } } } },
      });
      // Outreach nobody answered would only fill the inbox
      if (!known && thread.onlyOurs) continue;
      const complete =
        thread.messages.length >= thread.total || (known?._count.messages ?? 0) >= thread.total;
      messages.push(...(complete ? thread : await fetchHeyReachThread(apiKey, thread.threadId)).messages);
    }
  } catch (err) {
    if (err instanceof ProviderHttpError && err.status === 401) await keyRefused(integration);
    throw err;
  }
  return { messages, cursor: new Date(startedAt - LATE_MAIL_MS).toISOString(), changes: null };
}

async function keyRefused({ id, organizationId, workspaceId, displayName }: Integration) {
  await prisma.integration.update({
    where: { id },
    data: { status: 'ERROR', lastError: 'The API key was refused. Connect again with a new key.' },
  });
  await notifyMembers({
    organizationId,
    workspaceId,
    permission: 'integrations:manage',
    type: 'PROBLEM',
    title: `${displayName} needs to be connected again`,
    body: 'The API key was refused, so new replies do not arrive.',
    linkUrl: '/app/integrations',
    dedupeKey: `mailbox_${id}`,
  });
}

async function readGmail(
  integration: Integration,
  accessToken: string
): Promise<{
  messages: NormalizedEmailMessage[];
  cursor: string | null;
  changes: GmailChanges | null;
}> {
  const filterNew = async (ids: string[]) => {
    const known = await prisma.externalRecordMapping.findMany({
      where: { integrationId: integration.id, entityType: 'message', externalId: { in: ids } },
      select: { externalId: true },
    });
    const seen = new Set(known.map((k) => k.externalId));
    return ids.filter((id) => !seen.has(id));
  };
  const state = await prisma.integrationSyncState.findUnique({
    where: {
      integrationId_resourceType: { integrationId: integration.id, resourceType: 'messages' },
    },
  });
  const changes = state?.cursor ? await fetchGmailChanges(accessToken, state.cursor) : null;
  if (changes) {
    const ids = await filterNew(changes.addedIds);
    return {
      messages: await downloadGmailMessages(accessToken, ids),
      cursor: changes.cursor,
      changes,
    };
  }
  // First check, or away for so long that Gmail forgot the cursor. Read the new cursor first,
  // so that mail arriving during the import is not missed.
  const cursor = await getGmailCursor(accessToken);
  return { messages: await fetchGmailMessages(accessToken, SYNC_SIZE, filterNew), cursor, changes };
}

/** Someone answered from their own mail app, so an older AI draft must not go out as well. */
async function dropAnsweredDrafts(sent: IngestedEmail) {
  await prisma.approvalRequest.updateMany({
    where: {
      conversationId: sent.conversationId,
      status: 'PENDING',
      createdAt: { lt: sent.receivedAt },
    },
    data: { status: 'EXPIRED' },
  });
  const left = await prisma.approvalRequest.count({
    where: { conversationId: sent.conversationId, status: 'PENDING' },
  });
  if (!left) await resolveNotifications(`approval_${sent.conversationId}`);
}

/**
 * Imports new mail from every connected mailbox, and answers it where auto-reply is on.
 * The background timer passes `onlyDue` and doesn't wait for the AI to write its replies.
 */
export async function pollMailboxes({ onlyDue = false } = {}): Promise<void> {
  const mailboxes = await prisma.integration.findMany({
    where: {
      provider: { in: INBOX_PROVIDERS },
      status: 'CONNECTED',
      workspace: {
        deletedAt: null,
        organization: { deletedAt: null, status: { not: 'SUSPENDED' } },
      },
    },
    select: {
      id: true,
      provider: true,
      displayName: true,
      organizationId: true,
      workspaceId: true,
    },
  });
  await Promise.all(
    mailboxes.map(async ({ id, provider, displayName, ...owner }) => {
      const failures = schedule.get(id)?.failures ?? 0;
      if (onlyDue && (schedule.get(id)?.at ?? 0) > Date.now()) return;
      const every = CHECK_EVERY_MS[provider as keyof typeof CHECK_EVERY_MS];
      try {
        const { inbound } = await syncMailbox(id);
        // The first success after a restart counts too, because the failures were forgotten
        if (failures || !schedule.has(id)) await resolveNotifications(`mailbox_${id}`);
        schedule.set(id, { at: Date.now() + every, failures: 0 });
        const replies = autoReplyToAll(inbound);
        if (!onlyDue) await replies;
      } catch (err) {
        const wait = Math.min(every * 2 ** (failures + 1), MAX_BACKOFF_MS);
        schedule.set(id, { at: Date.now() + wait, failures: failures + 1 });
        logger.error({ err, integrationId: id }, 'Automatic mailbox check failed');
        if (failures + 1 === FAILURES_BEFORE_ALERT) {
          await notifyMembers({
            ...owner,
            permission: 'integrations:manage',
            type: 'PROBLEM',
            title: `No new messages from ${displayName}`,
            body: 'Neqtra has not been able to reach this account for about ten minutes. It keeps trying.',
            linkUrl: '/app/inbox',
            dedupeKey: `mailbox_${id}`,
          });
        }
      }
    })
  );
}

export function startMailboxPolling(tickMs = 1_000): void {
  const tick = async () => {
    await pollMailboxes({ onlyDue: true }).catch((err) =>
      logger.error({ err }, 'Mailbox polling failed')
    );
    setTimeout(tick, tickMs);
  };
  setTimeout(tick, tickMs);
}
