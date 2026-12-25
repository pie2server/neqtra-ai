import { prisma, type Prisma, type AgentExecutionMode } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';
import { recipientOf, type OutboundMessageResult } from '../../lib/adapters.js';
import { OUTBOUND_DISABLED_CODE, OUTBOUND_DISABLED_MESSAGE } from '../../lib/outbound-guard.js';
import { sendThroughOutbox, type BlockedCode } from '../messaging/outbox.service.js';

/**
 * AI reply business rules shared by manual drafts, automatic replies and every approval path.
 *
 * - Manual draft (POST /ai/replies/generate): produces an AIReplyDraft only. Never queues or sends.
 * - Automatic reply (processIncomingMessageLifecycle): may queue an approval or, for an ACTIVE
 *   AUTONOMOUS agent, send. Both re-check takeover and closure at the moment they act.
 * - Approval (web, external API, MCP): one claim per approval, delivery through deliverReplyGuarded.
 */

export {
  CLOSED_CONVERSATION_STATUSES,
  isConversationClosed,
  isHumanTakeover,
  statusAfterCustomerReply,
} from '../messaging/conversation-rules.js';
import { CLOSED_CONVERSATION_STATUSES, isConversationClosed, isHumanTakeover } from '../messaging/conversation-rules.js';

export type AgentPurpose = 'MANUAL_DRAFT' | 'AUTOMATIC_REPLY';

const agentInclude = { configuration: true, model: true, policies: true } satisfies Prisma.AIAgentInclude;
export type ExecutionAgent = Prisma.AIAgentGetPayload<{ include: typeof agentInclude }>;

/**
 * The one agent-selection policy for conversations.
 * - ACTIVE agents are eligible for everything and preferred.
 * - TESTING agents are eligible, but their automatic replies are capped at APPROVAL_REQUIRED.
 * - DRAFT, PAUSED, ARCHIVED and deleted agents are never used.
 * Without an explicit agent, the most recently updated eligible agent of the workspace is used.
 */
export async function selectExecutionAgent(input: {
  organizationId: string;
  workspaceId: string;
  agentId?: string | null;
  purpose: AgentPurpose;
}): Promise<{ agent: ExecutionAgent | null; executionMode: AgentExecutionMode }> {
  const scope = { organizationId: input.organizationId, workspaceId: input.workspaceId, deletedAt: null };
  let agent: ExecutionAgent | null;

  if (input.agentId) {
    agent = await prisma.aIAgent.findFirst({ where: { ...scope, id: input.agentId }, include: agentInclude });
    if (!agent) throw new NotFoundError('AIAgent');
    if (agent.status !== 'ACTIVE' && agent.status !== 'TESTING') {
      throw new AppError(
        409,
        'AGENT_NOT_ELIGIBLE',
        `This agent is ${agent.status}. Only ACTIVE or TESTING agents can handle conversations.`
      );
    }
  } else {
    const newest = (status: 'ACTIVE' | 'TESTING') =>
      prisma.aIAgent.findFirst({
        where: { ...scope, status },
        include: agentInclude,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      });
    agent = (await newest('ACTIVE')) ?? (await newest('TESTING'));
  }

  const configured = agent?.executionMode ?? 'APPROVAL_REQUIRED';
  const executionMode =
    input.purpose === 'AUTOMATIC_REPLY' && agent?.status === 'TESTING' && configured === 'AUTONOMOUS'
      ? 'APPROVAL_REQUIRED'
      : configured;
  return { agent, executionMode };
}

/**
 * Moves a conversation to AWAITING_APPROVAL and records the pending approval, unless a human took
 * it over or it was closed while the reply was being generated. The conditional update is atomic.
 */
export async function queueReplyForApproval(input: {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
  agentId: string | null;
  proposedReply: string;
}): Promise<{ approvalRequest: Prisma.ApprovalRequestGetPayload<object> | null; blocked?: 'HUMAN_TAKEOVER' | 'CONVERSATION_CLOSED' }> {
  return prisma.$transaction(async (tx) => {
    const moved = await tx.conversation.updateMany({
      where: {
        id: input.conversationId,
        assignedToId: null,
        status: { notIn: [...CLOSED_CONVERSATION_STATUSES] },
      },
      data: { status: 'AWAITING_APPROVAL' },
    });
    if (moved.count === 0) {
      const current = await tx.conversation.findUniqueOrThrow({ where: { id: input.conversationId } });
      return {
        approvalRequest: null,
        blocked: isHumanTakeover(current) ? ('HUMAN_TAKEOVER' as const) : ('CONVERSATION_CLOSED' as const),
      };
    }
    const approvalRequest = await tx.approvalRequest.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        conversationId: input.conversationId,
        agentId: input.agentId,
        proposedReply: input.proposedReply,
        status: 'PENDING',
      },
    });
    return { approvalRequest };
  });
}

export type GuardedDeliveryOutcome =
  | 'SENT'
  | 'ALREADY_SENT'
  | 'DELIVERY_FAILED'
  | 'BLOCKED_CLOSED'
  | 'BLOCKED_HUMAN_TAKEOVER'
  | 'BLOCKED_TAKEN_OVER_SINCE_QUEUED'
  | 'BLOCKED_OVERRIDE_NOT_ALLOWED'
  | 'BLOCKED_OPTED_OUT'
  | 'BLOCKED_APPROVAL_WITHDRAWN'
  | 'BLOCKED_NO_EMAIL'
  /** The provider may have sent it (5xx, timeout). Never retried automatically; reconcile first. */
  | 'DELIVERY_UNKNOWN'
  /** Outbox only: another request or worker holds this delivery right now. */
  | 'DELIVERY_IN_PROGRESS';

/**
 * Delivers an AI-written reply through the durable outbox (every flag state). The outbox's reserve
 * step re-checks takeover, closure and opt-out with the rows locked right before the provider call.
 * `AI_AUTONOMOUS` sends respect human takeover; `APPROVED` sends were reviewed by a person and
 * respect closure and opt-out only. A key that already has a delivery is never re-sent.
 */
export async function deliverReplyGuarded(input: {
  conversationId: string;
  sender: 'AI_AUTONOMOUS' | 'APPROVED';
  bodyText: string;
  idempotencyKey: string;
  senderUserId?: string | null;
  /**
   * For approved replies: a reply queued before a human took the conversation over is stale.
   * It is sent only with an explicit override by the current owner (or, once control was returned
   * to AI, by the approving user).
   */
  approvalGuard?: { queuedAt: Date; overrideBy: string | null };
  /** Approval details recorded on the delivery, applied when it is known to be SENT. */
  approval?: { id: string; decisionStatus: string; reviewerId: string | null; editedReply: string | null; decisionReason: string | null };
}): Promise<{
  outcome: GuardedDeliveryOutcome;
  dispatch?: OutboundMessageResult;
  message?: Prisma.MessageGetPayload<object> | null;
}> {
  return deliverReplyViaOutbox(input);
}

const BLOCKED_TO_OUTCOME: Record<BlockedCode, GuardedDeliveryOutcome> = {
  BLOCKED_CLOSED: 'BLOCKED_CLOSED',
  BLOCKED_HUMAN_TAKEOVER: 'BLOCKED_HUMAN_TAKEOVER',
  BLOCKED_OPTED_OUT: 'BLOCKED_OPTED_OUT',
  BLOCKED_CONTACT_DELETED: 'BLOCKED_OPTED_OUT', // a deleted contact is never contacted
  BLOCKED_TAKEN_OVER_SINCE_QUEUED: 'BLOCKED_TAKEN_OVER_SINCE_QUEUED',
  BLOCKED_OVERRIDE_NOT_ALLOWED: 'BLOCKED_OVERRIDE_NOT_ALLOWED',
  BLOCKED_APPROVAL_WITHDRAWN: 'BLOCKED_APPROVAL_WITHDRAWN',
  BLOCKED_ENROLLMENT_INACTIVE: 'BLOCKED_CLOSED',
  BLOCKED_SEQUENCE_CONVERSATION_CLOSED: 'BLOCKED_CLOSED',
  BLOCKED_NO_EMAIL: 'BLOCKED_NO_EMAIL',
  BLOCKED_ORG_STOPPED: 'BLOCKED_CLOSED',
};

/** Outbox delivery for AI replies; keys are scoped to the conversation's workspace. */
async function deliverReplyViaOutbox(input: Parameters<typeof deliverReplyGuarded>[0]) {
  const conversation = await prisma.conversation.findUniqueOrThrow({
    where: { id: input.conversationId },
    include: { contact: true },
  });
  const r = await sendThroughOutbox({
    organizationId: conversation.organizationId,
    workspaceId: conversation.workspaceId,
    idempotencyScope: conversation.workspaceId,
    // Approvals are keyed by approval id, so the web, external-API and MCP paths share one delivery.
    idempotencyKey: input.approval ? `approval:${input.approval.id}` : input.idempotencyKey,
    source: input.sender === 'AI_AUTONOMOUS' ? 'AI_AUTONOMOUS' : 'APPROVAL',
    contactId: conversation.contactId,
    conversationId: conversation.id,
    approvalRequestId: input.approval?.id ?? null,
    senderUserId: input.senderUserId ?? null,
    channel: conversation.channel,
    recipientAddress: recipientOf(conversation),
    subject: conversation.subject,
    bodyText: input.bodyText,
    threadId: conversation.externalThreadId,
    metadata: {
      requestKey: input.idempotencyKey,
      ...(input.approvalGuard
        ? { approvalGuard: { queuedAt: input.approvalGuard.queuedAt.toISOString(), overrideBy: input.approvalGuard.overrideBy } }
        : {}),
      ...(input.approval ? { approval: input.approval } : {}),
    },
  });
  const message = r.messageId ? await prisma.message.findUnique({ where: { id: r.messageId } }) : null;
  const unknownDispatch = { delivered: false, outcomeUnknown: true } as OutboundMessageResult;
  switch (r.outcome) {
    case 'SENT':
      return { outcome: 'SENT' as const, dispatch: r.dispatch, message };
    case 'ALREADY_SENT':
      return { outcome: 'ALREADY_SENT' as const, message };
    case 'BLOCKED':
      return { outcome: BLOCKED_TO_OUTCOME[r.blocked!] };
    case 'UNKNOWN':
      return { outcome: 'DELIVERY_UNKNOWN' as const, dispatch: r.dispatch ?? unknownDispatch, message };
    case 'IN_PROGRESS':
      return { outcome: 'DELIVERY_IN_PROGRESS' as const, dispatch: unknownDispatch };
    default:
      return { outcome: 'DELIVERY_FAILED' as const, dispatch: r.dispatch };
  }
}

/**
 * Approves a pending reply and delivers it. The PENDING -> decision claim is atomic, so a duplicate
 * or concurrent approve finds nothing pending. If nothing was sent, the approval goes back to
 * PENDING so it can be retried or rejected.
 */
export async function approveAndDeliver(input: {
  approvalId: string;
  organizationId: string;
  workspaceId?: string | null;
  editedReply?: string;
  reviewerId: string | null;
  decisionReason?: string;
  idempotencyKey: string;
  /** Explicit "send anyway" for a reply queued before a human takeover. Only callers with a user identity may pass it. */
  overrideTakeover?: boolean;
  /** Added below the reply, e.g. the link of the meeting that was just booked. */
  appendText?: string;
}) {
  const decisionStatus = input.editedReply ? 'EDITED_AND_APPROVED' : 'APPROVED';
  const claimed = await prisma.approvalRequest.updateMany({
    where: {
      id: input.approvalId,
      organizationId: input.organizationId,
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      status: 'PENDING',
    },
    data: { status: decisionStatus },
  });
  if (claimed.count === 0) throw new NotFoundError('Pending ApprovalRequest');

  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: input.approvalId } });
  const finalText = [input.editedReply ?? approval.proposedReply, input.appendText].filter(Boolean).join('\n\n');
  const releaseClaim = () =>
    prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'PENDING' } });

  let result: Awaited<ReturnType<typeof deliverReplyGuarded>>;
  try {
    result = await deliverReplyGuarded({
      conversationId: approval.conversationId,
      sender: 'APPROVED',
      bodyText: finalText,
      idempotencyKey: input.idempotencyKey,
      senderUserId: input.reviewerId,
      approvalGuard: {
        queuedAt: approval.createdAt,
        overrideBy: input.overrideTakeover && input.reviewerId ? input.reviewerId : null,
      },
      approval: {
        id: approval.id,
        decisionStatus,
        reviewerId: input.reviewerId,
        editedReply: input.editedReply ?? null,
        decisionReason:
          [input.decisionReason, input.overrideTakeover ? 'Sent with human-takeover override' : null]
            .filter(Boolean)
            .join('; ') || null,
      },
    });
  } catch (err) {
    // Release only if nothing may have reached the provider; a dispatched delivery keeps the claim.
    const d = await prisma.outboundDelivery
      .findFirst({ where: { organizationId: approval.organizationId, idempotencyKey: `approval:${approval.id}` } })
      .catch(() => null);
    if (!d || (!d.dispatchStartedAt && d.state !== 'SENT')) await releaseClaim();
    throw err;
  }

  if (result.outcome === 'SENT' || result.outcome === 'ALREADY_SENT') {
    const updated = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } });
    return { approval: updated, delivered: true, deliveryNote: 'Approved and dispatched via connected channel.' };
  }

  if (result.outcome === 'DELIVERY_UNKNOWN' || result.outcome === 'DELIVERY_IN_PROGRESS') {
    // The approval stays claimed: approving again cannot send a second copy. Reconciling the
    // delivery (POST /outbound-deliveries/:id/reconcile) completes it or returns it to PENDING.
    const held = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } });
    return {
      approval: held,
      delivered: false,
      outcomeUnknown: true,
      deliveryNote:
        result.outcome === 'DELIVERY_IN_PROGRESS'
          ? 'This reply is being delivered right now.'
          : 'The provider may have sent this reply. It is held until someone reconciles it against the Sent folder.',
    };
  }
  const pending = await releaseClaim();
  if (result.outcome === 'BLOCKED_CLOSED') {
    throw new AppError(409, 'CONVERSATION_CLOSED', 'This conversation is closed. Reopen it before sending, or reject the reply.');
  }
  if (result.outcome === 'BLOCKED_OPTED_OUT') {
    throw new AppError(409, 'CONTACT_OPTED_OUT', 'This contact has opted out. The reply was not sent.');
  }
  if (result.outcome === 'BLOCKED_TAKEN_OVER_SINCE_QUEUED') {
    throw new AppError(
      409,
      'APPROVAL_STALE_AFTER_TAKEOVER',
      'A person took this conversation over after the reply was queued. Send it only with an explicit override.'
    );
  }
  if (result.outcome === 'BLOCKED_OVERRIDE_NOT_ALLOWED') {
    throw new AppError(403, 'TAKEOVER_OVERRIDE_FORBIDDEN', 'Only the person who owns this conversation can override the takeover.');
  }
  if (result.outcome === 'BLOCKED_NO_EMAIL') {
    throw new AppError(422, 'CONTACT_HAS_NO_EMAIL', 'This contact has no email address. The reply was not sent.');
  }
  if (result.outcome === 'BLOCKED_APPROVAL_WITHDRAWN') {
    throw new AppError(409, 'APPROVAL_WITHDRAWN', 'This approval is no longer approved. Approve it again to send.');
  }
  if (result.dispatch?.failureCode === OUTBOUND_DISABLED_CODE) {
    throw new AppError(403, OUTBOUND_DISABLED_CODE, OUTBOUND_DISABLED_MESSAGE);
  }
  // DELIVERY_FAILED: nothing was sent and the approval is PENDING again.
  return { approval: pending, delivered: false, outcomeUnknown: false, requiresConnection: Boolean(result.dispatch?.requiresConnection), deliveryNote: result.dispatch?.errorMessage };
}
