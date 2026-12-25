import crypto from 'node:crypto';
import { prisma, type Prisma } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';
import { recipientOf, type OutboundMessageResult } from '../../lib/adapters.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { OUTBOUND_DISABLED_CODE, OUTBOUND_DISABLED_MESSAGE } from '../../lib/outbound-guard.js';
import { realtimeBus } from '../../lib/realtime.js';
import { hashPayload, ORG_SCOPE, sendThroughOutbox, type BlockedCode } from './outbox.service.js';

/**
 * One send path for replies a person writes: the inbox manual reply (G2) and the external API
 * thread message (G3), through the durable outbox in every flag state. Closure and consent are
 * re-checked with the rows locked in the outbox's reserve step, right before the provider call.
 * The key is scoped to the caller's workspace (or the organization for org-level callers).
 */

export type HumanSendSource = 'MANUAL' | 'EXTERNAL_API';

export interface HumanSendInput {
  conversationId: string;
  organizationId: string;
  workspaceId?: string | null;
  source: HumanSendSource;
  senderUserId: string | null;
  bodyText: string;
  bodyHtml?: string;
  attachments?: { fileName: string; mimeType: string; sizeBytes: number; storageKey: string }[];
  /** Client-supplied key; retries with the same key never send twice. */
  idempotencyKey?: string;
}

export type HumanSendOutcome = 'SENT' | 'ALREADY_SENT' | 'UNKNOWN' | 'IN_PROGRESS';

const messageInclude = {
  senderUser: { select: { id: true, fullName: true, email: true } },
  attachments: true,
} satisfies Prisma.MessageInclude;
type SentMessage = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

function blockedError(code: BlockedCode): AppError {
  if (code === 'BLOCKED_CLOSED') {
    return new AppError(409, 'CONVERSATION_CLOSED', 'This conversation is closed. Reopen it before replying.');
  }
  if (code === 'BLOCKED_NO_EMAIL') {
    return new AppError(422, 'CONTACT_HAS_NO_EMAIL', 'This contact has no email address. The message was not sent.');
  }
  return new AppError(409, 'CONTACT_OPTED_OUT', 'This contact has opted out or was deleted. The message was not sent.');
}

function deliveryError(
  dispatch: Pick<OutboundMessageResult, 'requiresConnection' | 'rateLimited' | 'failureCode' | 'errorMessage' | 'retryable'> | undefined,
  messageId: string | null,
  channel: string
): AppError {
  if (dispatch?.requiresConnection) {
    return new AppError(422, 'CHANNEL_CONNECTION_REQUIRED', dispatch.errorMessage ?? 'Channel provider is not connected', {
      channel,
      requiresConnection: true,
    });
  }
  if (dispatch?.failureCode === OUTBOUND_DISABLED_CODE) {
    return new AppError(403, OUTBOUND_DISABLED_CODE, OUTBOUND_DISABLED_MESSAGE, { messageId, deliveryStatus: 'FAILED', retryable: false });
  }
  const status = dispatch?.rateLimited
    ? 429
    : dispatch?.failureCode === 'NOT_IMPLEMENTED'
      ? 501
      : dispatch?.failureCode === 'SEND_SCOPE_NOT_GRANTED'
        ? 403
        : 502;
  return new AppError(status, dispatch?.failureCode ?? 'CHANNEL_DELIVERY_FAILED', dispatch?.errorMessage ?? 'Channel delivery failed', {
    messageId,
    deliveryStatus: 'FAILED',
    retryable: Boolean(dispatch?.retryable),
  });
}

export async function sendHumanMessage(input: HumanSendInput): Promise<{
  outcome: HumanSendOutcome;
  message: SentMessage | null;
  deliveryId?: string;
}> {
  const conversation = await prisma.conversation.findFirst({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    },
    include: { contact: true },
  });
  if (!conversation) throw new NotFoundError('Conversation');

  const result = await viaOutbox(input, conversation);

  if (result.outcome === 'SENT') {
    await recordActivityEvent({
      organizationId: conversation.organizationId,
      workspaceId: conversation.workspaceId,
      actorId: input.senderUserId,
      contactId: conversation.contactId,
      conversationId: conversation.id,
      eventType: 'MESSAGE_SENT',
      title: `Reply sent via ${result.message?.providerName ?? conversation.channel}`,
      description: input.bodyText.slice(0, 140),
    });
    if (result.message) {
      realtimeBus.emit(
        conversation.organizationId,
        'message.created',
        { conversationId: conversation.id, messageId: result.message.id, direction: 'OUTBOUND' },
        conversation.workspaceId
      );
    }
  }
  return result;
}

type ConversationWithContact = Prisma.ConversationGetPayload<{ include: { contact: true } }>;

async function recordFailure(conversation: ConversationWithContact, actorId: string | null, messageId: string | null, error: string) {
  await recordActivityEvent({
    organizationId: conversation.organizationId,
    workspaceId: conversation.workspaceId,
    actorId,
    contactId: conversation.contactId,
    conversationId: conversation.id,
    eventType: 'MESSAGE_FAILED',
    title: `Delivery failed via ${conversation.channel}`,
    description: error.slice(0, 140),
  });
  realtimeBus.emit(
    conversation.organizationId,
    'message.failed',
    { conversationId: conversation.id, messageId, error },
    conversation.workspaceId
  );
}

/** Durable intent, workspace-scoped key, explicit UNKNOWN. */
async function viaOutbox(input: HumanSendInput, conversation: ConversationWithContact) {
  const key = `${input.source === 'MANUAL' ? 'manual' : 'ext'}:${input.idempotencyKey ?? crypto.randomUUID()}`;
  const r = await sendThroughOutbox({
    organizationId: conversation.organizationId,
    workspaceId: conversation.workspaceId,
    idempotencyScope: input.workspaceId ?? ORG_SCOPE,
    idempotencyKey: key,
    payloadHash: hashPayload([conversation.id, input.bodyText, input.bodyHtml ?? null, input.attachments ?? []]),
    source: input.source,
    contactId: conversation.contactId,
    conversationId: conversation.id,
    senderUserId: input.senderUserId,
    channel: conversation.channel,
    recipientAddress: recipientOf(conversation),
    subject: conversation.subject,
    bodyText: input.bodyText,
    bodyHtml: input.bodyHtml ?? null,
    threadId: conversation.externalThreadId,
    metadata: input.attachments?.length ? { attachments: input.attachments } : {},
  });
  const message = r.messageId ? await prisma.message.findUnique({ where: { id: r.messageId }, include: messageInclude }) : null;
  if (r.outcome === 'BLOCKED') throw blockedError(r.blocked!);
  if (r.outcome === 'FAILED') {
    const dispatch = r.dispatch ?? {
      requiresConnection: r.delivery.failureCode === 'MISSING_CONNECTION' || r.delivery.failureCode === 'MISSING_CREDENTIALS',
      failureCode: r.delivery.failureCode as OutboundMessageResult['failureCode'],
      errorMessage: r.delivery.lastError ?? undefined,
    };
    if (r.dispatch) await recordFailure(conversation, input.senderUserId, r.messageId ?? null, dispatch.errorMessage ?? 'Delivery failed');
    throw deliveryError(dispatch, r.messageId ?? null, conversation.channel);
  }
  const outcome: HumanSendOutcome = r.outcome;
  return { outcome, message, deliveryId: r.delivery.id };
}
