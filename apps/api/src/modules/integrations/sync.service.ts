import { prisma, type Prisma } from '@neqtra/database';
import { decryptSecret } from '@neqtra/shared';
import { fetchGmailMessages, fetchOutlookMessages, getProviderAdapter } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { realtimeBus } from '../../lib/realtime.js';
import { logger } from '../../lib/logger.js';
import { statusAfterCustomerReply } from '../ai/reply-policy.js';

const AUTO_SYNC_PROVIDERS = ['GMAIL', 'OUTLOOK'] as const;
const AUTO_SYNC_INTERVAL_MS = 60_000;

// shortcut: in-process lock; with several API instances, two may sync one mailbox at once — move to a DB/Redis lock before scaling out.
const syncing = new Set<string>();

export class SyncInProgressError extends Error {}

type IntegrationWithSecrets = Prisma.IntegrationGetPayload<{
  include: { oauthTokens: true; credentials: true };
}>;

const loadIntegration = (id: string) =>
  prisma.integration.findUnique({
    where: { id },
    include: {
      oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
      credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

/**
 * Imports new provider messages (and contacts, where the adapter supports it) into the unified
 * inbox, records an IntegrationSyncJob, and pushes realtime events so open inboxes refresh.
 * Throws SyncInProgressError if this mailbox is already syncing; otherwise returns the job.
 */
export async function runIntegrationSync(integration: IntegrationWithSecrets) {
  if (syncing.has(integration.id)) throw new SyncInProgressError(integration.id);
  syncing.add(integration.id);
  try {
    return await syncOnce(integration);
  } finally {
    syncing.delete(integration.id);
  }
}

async function syncOnce(integration: IntegrationWithSecrets) {
  const job = await prisma.integrationSyncJob.create({
    data: {
      organizationId: integration.organizationId,
      workspaceId: integration.workspaceId,
      integrationId: integration.id,
      provider: integration.provider,
      jobType: 'incremental_sync',
      status: 'RUNNING',
      startedAt: new Date(),
    },
  });

  let syncedCount = 0;
  let syncedContacts = 0;
  try {
    const creds: Record<string, string> = integration.credentials[0]
      ? (JSON.parse(
          decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
        ) as Record<string, string>)
      : {};
    if (integration.oauthTokens[0]) {
      creds.accessToken = await resolveFreshOAuthAccessToken(
        integration.provider,
        integration.oauthTokens[0]
      );
    }

    const adapter = getProviderAdapter(integration.provider);
    const messages =
      integration.provider === 'GMAIL' && creds.accessToken
        ? await fetchGmailMessages(creds.accessToken, 10)
        : integration.provider === 'OUTLOOK' && creds.accessToken
          ? await fetchOutlookMessages(creds.accessToken, 10)
          : adapter?.listMessages
            ? await adapter.listMessages(creds, 15)
            : [];

    for (const msg of messages) {
      const mapped = await prisma.externalRecordMapping.findUnique({
        where: {
          integrationId_entityType_externalId: {
            integrationId: integration.id,
            entityType: 'message',
            externalId: msg.externalMessageId,
          },
        },
      });
      if (mapped) continue;

      let contact = await prisma.contact.findFirst({
        where: { workspaceId: integration.workspaceId, email: msg.fromEmail, deletedAt: null },
      });
      if (!contact) {
        contact = await prisma.contact.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            firstName: msg.fromName || msg.fromEmail.split('@')[0],
            email: msg.fromEmail,
            source: integration.provider.toLowerCase(),
          },
        });
      }

      const receivedAt = new Date(msg.receivedAt);
      let conv = await prisma.conversation.findFirst({
        where: {
          workspaceId: integration.workspaceId,
          externalThreadId: msg.externalThreadId,
        },
      });
      const isNewConversation = !conv;
      if (!conv) {
        conv = await prisma.conversation.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            contactId: contact.id,
            channel: 'email',
            externalThreadId: msg.externalThreadId,
            subject: msg.subject,
            status: 'OPEN',
            unreadCount: 1,
            lastMessageAt: receivedAt,
          },
        });
      } else {
        // A new reply in a known thread moves it up the inbox and marks it unread.
        conv = await prisma.conversation.update({
          where: { id: conv.id },
          data: {
            unreadCount: { increment: 1 },
            status: statusAfterCustomerReply(conv.status),
            ...(!conv.lastMessageAt || conv.lastMessageAt < receivedAt
              ? { lastMessageAt: receivedAt }
              : {}),
          },
        });
      }

      const savedMsg = await prisma.message.create({
        data: {
          organizationId: integration.organizationId,
          conversationId: conv.id,
          senderType: 'CONTACT',
          direction: 'INBOUND',
          bodyText: msg.bodyText,
          externalMessageId: msg.externalMessageId,
          providerName: integration.provider,
          receivedAt,
        },
      });

      await prisma.externalRecordMapping.create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          provider: integration.provider,
          entityType: 'message',
          internalId: savedMsg.id,
          externalId: msg.externalMessageId,
          lastOrigin: 'external',
        },
      });

      realtimeBus.emit(
        integration.organizationId,
        isNewConversation ? 'conversation.created' : 'message.created',
        { conversationId: conv.id, messageId: savedMsg.id, source: 'provider_sync' },
        integration.workspaceId
      );
      syncedCount++;
    }

    if (adapter?.listContacts) {
      const extContacts = await adapter.listContacts(creds, 25);
      for (const c of extContacts) {
        if (!c.email || !c.externalId) continue;
        const mapped = await prisma.externalRecordMapping.findUnique({
          where: {
            integrationId_entityType_externalId: {
              integrationId: integration.id,
              entityType: 'contact',
              externalId: c.externalId,
            },
          },
        });
        if (mapped) continue;

        const savedContact = await prisma.contact.upsert({
          where: { workspaceId_email: { workspaceId: integration.workspaceId, email: c.email } },
          update: {
            firstName: c.firstName || undefined,
            lastName: c.lastName || undefined,
            company: c.company || undefined,
            jobTitle: c.jobTitle || undefined,
          },
          create: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            email: c.email,
            firstName: c.firstName || c.email.split('@')[0],
            lastName: c.lastName ?? null,
            company: c.company ?? null,
            jobTitle: c.jobTitle ?? null,
            source: c.source,
          },
        });

        await prisma.externalRecordMapping.create({
          data: {
            organizationId: integration.organizationId,
            workspaceId: integration.workspaceId,
            integrationId: integration.id,
            provider: integration.provider,
            entityType: 'contact',
            internalId: savedContact.id,
            externalId: c.externalId,
            lastOrigin: 'external',
          },
        });
        syncedContacts++;
      }
    }

    const completedJob = await prisma.integrationSyncJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        endedAt: new Date(),
        summary: { syncedCount, syncedContacts },
      },
    });

    await prisma.integration.update({
      where: { id: integration.id },
      data: { lastSyncedAt: new Date(), lastError: null },
    });

    return { ok: true as const, job: completedJob };
  } catch (syncErr) {
    const failedJob = await prisma.integrationSyncJob.update({
      where: { id: job.id },
      data: {
        status: 'FAILED',
        endedAt: new Date(),
        errorMessage: syncErr instanceof Error ? syncErr.message : 'Sync failed',
      },
    });
    return { ok: false as const, job: failedJob };
  }
}

/** Token refresh rejected (400/401) or mailbox API refused (401/403): needs the user to reconnect. */
function isAuthFailure(message: string | null | undefined) {
  return /(token refresh failed|list messages failed|messages failed) \((400|401|403)\)/i.test(
    message ?? ''
  );
}

/** One pass over every connected mailbox; mailboxes already syncing are skipped. */
export async function runAutoSyncTick() {
  const integrations = await prisma.integration.findMany({
    where: { status: 'CONNECTED', provider: { in: [...AUTO_SYNC_PROVIDERS] } },
    select: { id: true },
  });

  for (const { id } of integrations) {
    if (syncing.has(id)) continue;
    const integration = await loadIntegration(id);
    if (!integration || integration.status !== 'CONNECTED') continue;
    try {
      const result = await runIntegrationSync(integration);
      if (!result.ok) {
        const reauth = isAuthFailure(result.job.errorMessage);
        await prisma.integration.update({
          where: { id },
          data: {
            lastError: result.job.errorMessage,
            ...(reauth ? { status: 'REQUIRES_REAUTH' } : {}),
          },
        });
        logger.warn(
          { integrationId: id, provider: integration.provider, reauth, error: result.job.errorMessage },
          'Mailbox auto-sync failed'
        );
      }
    } catch (err) {
      if (err instanceof SyncInProgressError) continue;
      logger.error({ err, integrationId: id }, 'Mailbox auto-sync error');
    }
  }
}

let timer: NodeJS.Timeout | null = null;
let inFlight: Promise<void> | null = null;

export function startMailboxAutoSync() {
  if (timer) return;
  const tick = () => {
    if (inFlight) return;
    inFlight = runAutoSyncTick()
      .catch((err) => logger.error({ err }, 'Mailbox auto-sync tick error'))
      .finally(() => {
        inFlight = null;
      });
  };
  tick();
  timer = setInterval(tick, AUTO_SYNC_INTERVAL_MS);
  logger.info({ intervalMs: AUTO_SYNC_INTERVAL_MS }, 'Mailbox auto-sync started');
}

export async function stopMailboxAutoSync() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (inFlight) await inFlight;
}
