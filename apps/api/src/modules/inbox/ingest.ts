import { prisma, type Integration } from '@neqtra/database';
import type { LinkedInPerson, NormalizedEmailMessage } from '@neqtra/integrations';
import { messageArrived } from '../workflows/events.js';
import { decideFolder, refileThread } from './folders.js';

export interface IngestedEmail {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
  messageId: string;
  fromEmail: string;
  receivedAt: Date;
  isBulk: boolean;
  isAutomated: boolean;
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 100);

/** The `/in/<name>` part, however the address was typed. */
const profileOf = (url?: string | null) =>
  /linkedin\.com\/in\/([^/?#\s]+)/i.exec(url ?? '')?.[1].toLowerCase();

async function linkedInContact(
  { organizationId, workspaceId, provider }: Pick<Integration, 'organizationId' | 'workspaceId' | 'provider'>,
  person: LinkedInPerson
) {
  const profile = profileOf(person.profileUrl);
  const known = profile
    ? await prisma.contact.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          linkedinUrl: { contains: `/in/${profile}`, mode: 'insensitive' },
        },
        orderBy: { createdAt: 'asc' },
      })
    : [];
  return (
    known.find((c) => profileOf(c.linkedinUrl) === profile) ??
    prisma.contact.create({
      data: {
        organizationId,
        workspaceId,
        firstName: person.firstName,
        lastName: person.lastName,
        company: person.company,
        jobTitle: person.jobTitle,
        linkedinUrl: person.profileUrl,
        source: provider.toLowerCase(),
      },
    })
  );
}

const ADDRESS = /[^\s<>"',;:()]+@[^\s<>"',;:()]+\.[a-z]{2,}/gi;

/** Saves the email address someone gives after being asked for it. An invitation needs one. */
async function saveGivenEmail(conversationId: string, bodyText: string) {
  const [address, ...others] = bodyText.match(ADDRESS) ?? [];
  if (!address || others.length) return;
  const conversation = await prisma.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    select: {
      workspaceId: true,
      contact: { select: { id: true, email: true } },
      messages: { where: { direction: 'OUTBOUND' }, orderBy: { sentAt: 'desc' }, take: 1, select: { bodyText: true } },
    },
  });
  if (conversation.contact.email || !/mail/i.test(conversation.messages[0]?.bodyText ?? '')) return;
  const email = address.toLowerCase();
  const { workspaceId, contact } = conversation;
  if (await prisma.contact.count({ where: { workspaceId, email } })) return;
  await prisma.contact.update({ where: { id: contact.id }, data: { email } });
}

/**
 * Stores one synced email in its thread and files it in the right folder.
 * Returns null when the email was already imported or has no usable counterpart address.
 */
export async function ingestEmail(
  integration: Pick<Integration, 'id' | 'organizationId' | 'workspaceId' | 'provider' | 'createdAt'>,
  msg: NormalizedEmailMessage
): Promise<IngestedEmail | null> {
  const { organizationId, workspaceId } = integration;

  const mapped = await prisma.externalRecordMapping.findUnique({
    where: {
      integrationId_entityType_externalId: {
        integrationId: integration.id,
        entityType: 'message',
        externalId: msg.externalMessageId,
      },
    },
  });
  if (mapped) return null;

  const recordMapping = (messageId: string) =>
    prisma.externalRecordMapping.create({
      data: {
        organizationId,
        workspaceId,
        integrationId: integration.id,
        provider: integration.provider,
        entityType: 'message',
        internalId: messageId,
        externalId: msg.externalMessageId,
        lastOrigin: 'external',
      },
    });

  const outbound = Boolean(msg.isOutbound);
  const counterpart = outbound ? msg.toEmail : msg.fromEmail;
  const at = new Date(msg.receivedAt);

  let conv = await prisma.conversation.findFirst({
    where: { workspaceId, externalThreadId: msg.externalThreadId },
  });

  // A message sent from Neqtra comes back through sync with the same provider id
  const alreadyStored = await prisma.message.findFirst({
    where: { externalMessageId: msg.externalMessageId, conversation: { workspaceId } },
    select: { id: true },
  });
  if (alreadyStored) return null;
  const { linkedIn } = msg;
  if (!conv && !counterpart && !linkedIn) return null;

  if (conv && outbound && !msg.isDraft) {
    // Outlook doesn't say which id a sent email gets, so recognise our own copy by its text
    const candidates = await prisma.message.findMany({
      where: {
        conversationId: conv.id,
        direction: 'OUTBOUND',
        externalMessageId: null,
        deliveryStatus: { in: ['SENT', 'QUEUED'] },
        sentAt: {
          gte: new Date(at.getTime() - 10 * 60_000),
          lte: new Date(at.getTime() + 10 * 60_000),
        },
      },
    });
    const own = candidates.find((m) => squash(m.bodyText) === squash(msg.bodyText));
    if (own) {
      await prisma.message.update({
        where: { id: own.id },
        data: { externalMessageId: msg.externalMessageId },
      });
      await recordMapping(own.id);
      return null;
    }
  }

  const signals = {
    fromEmail: msg.fromEmail,
    subject: msg.subject,
    bodyText: msg.bodyText,
    providerFolder: msg.providerFolder,
    isBulk: msg.isBulk,
    authFailed: msg.authFailed,
  };
  const providerRemoved = msg.providerFolder === 'spam' || msg.providerFolder === 'trash';
  const unread = !outbound && msg.isUnread !== false;

  if (!conv) {
    const contact = linkedIn
      ? await linkedInContact(integration, linkedIn)
      : (await prisma.contact.findUnique({
        where: { workspaceId_email: { workspaceId, email: counterpart } },
      })) ??
      (await prisma.contact.create({
        data: {
          organizationId,
          workspaceId,
          firstName: (outbound ? undefined : msg.fromName) || counterpart.split('@')[0],
          email: counterpart,
          source: integration.provider.toLowerCase(),
        },
      }));
    const decision =
      linkedIn
        ? { folder: 'INBOX' as const, reason: null }
        : outbound && !providerRemoved
        ? { folder: 'INBOX' as const, reason: 'Conversation you started' }
        : await decideFolder(workspaceId, contact.id, signals);

    conv = await prisma.conversation.create({
      data: {
        organizationId,
        workspaceId,
        contactId: contact.id,
        channel: linkedIn ? 'linkedin' : 'email',
        externalThreadId: msg.externalThreadId,
        subject: linkedIn ? null : msg.subject,
        status: msg.isArchived ? 'ARCHIVED' : outbound && !msg.isDraft ? 'WAITING_FOR_CUSTOMER' : 'OPEN',
        unreadCount: unread ? 1 : 0,
        lastMessageAt: at,
        lastMessageDirection: msg.isDraft ? null : outbound ? 'OUTBOUND' : 'INBOUND',
        folder: decision.folder,
        folderReason: decision.reason,
      },
    });
  } else {
    if (outbound) {
      // Editing or sending a draft gives it a new provider id, so drop the superseded copy
      await prisma.message.deleteMany({
        where: {
          conversationId: conv.id,
          deliveryStatus: 'DRAFT',
          providerName: integration.provider,
          externalMessageId: { not: null },
        },
      });
    }
    const isLatest = !conv.lastMessageAt || at >= conv.lastMessageAt;
    const refile = !outbound && isLatest && !linkedIn ? await refileThread(conv, signals) : {};
    await prisma.conversation.update({
      where: { id: conv.id },
      data: {
        ...(unread ? { unreadCount: { increment: 1 } } : {}),
        ...(isLatest && !msg.isDraft
          ? {
              lastMessageAt: at,
              lastMessageDirection: outbound ? 'OUTBOUND' : 'INBOUND',
              ...(msg.isArchived
                ? {}
                : { status: outbound ? 'WAITING_FOR_CUSTOMER' : 'WAITING_FOR_TEAM' }),
            }
          : {}),
        ...refile,
      },
    });
  }

  const saved = await prisma.message.create({
    data: {
      organizationId,
      conversationId: conv.id,
      senderType: outbound ? 'HUMAN_AGENT' : 'CONTACT',
      direction: outbound ? 'OUTBOUND' : 'INBOUND',
      recipientAddress: msg.toEmail || null,
      bodyText: msg.bodyText,
      deliveryStatus: msg.isDraft ? 'DRAFT' : outbound ? 'SENT' : 'DELIVERED',
      externalMessageId: msg.externalMessageId,
      providerName: integration.provider,
      ...(msg.rfcMessageId ? { metadata: { rfcMessageId: msg.rfcMessageId } } : {}),
      sentAt: at,
      receivedAt: outbound ? null : at,
    },
  });

  await recordMapping(saved.id);
  if (linkedIn && !outbound) await saveGivenEmail(conv.id, msg.bodyText);
  if (!outbound && !msg.isDraft && !msg.isBulk && !msg.isAutomated) {
    void messageArrived(saved.id, integration.createdAt);
  }
  return {
    organizationId,
    workspaceId,
    conversationId: conv.id,
    messageId: saved.id,
    fromEmail: msg.fromEmail,
    receivedAt: at,
    isBulk: Boolean(msg.isBulk),
    isAutomated: Boolean(msg.isAutomated),
  };
}
