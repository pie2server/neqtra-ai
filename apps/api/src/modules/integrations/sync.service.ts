import { createContact } from '../../lib/contacts.js';
import { prisma, type Prisma } from '@neqtra/database';
import { decryptSecret } from '@neqtra/shared';
import { getProviderAdapter } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { messageArrived } from '../workflows/events.js';
import { realtimeBus } from '../../lib/realtime.js';
import { autoReplyToAll } from '../inbox/auto-reply.js';
import { INBOX_PROVIDERS, syncMailbox } from '../inbox/sync.js';
import { statusAfterCustomerReply } from '../ai/reply-policy.js';

// shortcut: in-process lock; with several API instances, two may sync one mailbox at once — move to a DB/Redis lock before scaling out.
const syncing = new Set<string>();

export class SyncInProgressError extends Error {}

type IntegrationWithSecrets = Prisma.IntegrationGetPayload<{
  include: { oauthTokens: true; credentials: true };
}>;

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
    if (INBOX_PROVIDERS.includes(integration.provider as never)) {
      const result = await syncMailbox(integration.id);
      syncedCount = result.syncedCount;
      // Writing replies can take a while, so don't hold up the sync response
      void autoReplyToAll(result.inbound);
    } else {
      ({ syncedCount, syncedContacts } = await importFromProvider(integration));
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

/** Imports messages and contacts through the provider's adapter. */
async function importFromProvider(integration: IntegrationWithSecrets) {
  let syncedCount = 0;
  let syncedContacts = 0;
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
  const messages = adapter?.listMessages ? await adapter.listMessages(creds, 15) : [];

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
      contact = await createContact({
        organizationId: integration.organizationId,
        workspaceId: integration.workspaceId,
        firstName: msg.fromName || msg.fromEmail.split('@')[0],
        email: msg.fromEmail,
        source: integration.provider.toLowerCase(),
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
    void messageArrived(savedMsg.id, integration.createdAt);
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
  return { syncedCount, syncedContacts };
}
