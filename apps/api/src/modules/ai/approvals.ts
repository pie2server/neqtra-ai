import { prisma, type Prisma } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { realtimeBus } from '../../lib/realtime.js';
import { resolveNotifications } from '../notifications/notify.js';
import { markDetailsSent, meetingDetails } from '../meetings/details.js';
import { bookProposal, type MeetingProposal } from '../meetings/booking.service.js';
import { approveAndDeliver } from './reply-policy.js';

/** Refreshes open inboxes and dashboards after a draft, approval or rejection. */
export function announceThreadChange(thread: {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
}) {
  realtimeBus.emit(
    thread.organizationId,
    'conversation.updated',
    { conversationId: thread.conversationId },
    thread.workspaceId
  );
}

/** Once nothing is left to review, the thread is no longer "awaiting approval". */
export async function reopenIfReviewed(tx: Prisma.TransactionClient, conversationId: string) {
  const pending = await tx.approvalRequest.count({ where: { conversationId, status: 'PENDING' } });
  if (pending) return;
  await tx.conversation.updateMany({
    where: { id: conversationId, status: 'AWAITING_APPROVAL' },
    data: { status: 'OPEN' },
  });
}

export interface ApproveInput {
  approvalId: string;
  organizationId: string;
  userId: string;
  editedReply?: string;
  /** Send the reply but don't make the booking that came with it. */
  withoutMeeting?: boolean;
  /** "Send anyway" after someone took the conversation over. */
  overrideTakeover?: boolean;
}

const beingSent = new Set<string>();

/** Books what the reply promises, then sends it. */
export async function approveReply(input: ApproveInput) {
  // Two people, or two of someone's devices, can approve at the same moment
  if (beingSent.has(input.approvalId)) throw new ConflictError('This reply is already being sent.');
  beingSent.add(input.approvalId);
  try {
    const approval = await prisma.approvalRequest.findFirst({
      where: {
        id: input.approvalId,
        organizationId: input.organizationId,
        status: 'PENDING',
      },
      include: { conversation: { include: { contact: true } } },
    });
    if (!approval) throw new NotFoundError('Pending ApprovalRequest');

    // First, because the reply says that it's booked
    const proposal = approval.proposedMeeting as unknown as MeetingProposal | null;
    let bookedId: string | null = null;
    let appendText: string | undefined;
    if (proposal && !input.withoutMeeting) {
      const meeting = await bookProposal({
        proposal,
        conversation: approval.conversation,
        idempotencyKey: `approval_${approval.id}`,
        actorId: input.userId,
      });
      appendText = (await meetingDetails(meeting)) ?? undefined;
      if (appendText) bookedId = meeting.id;
    }

    const result = await approveAndDeliver({
      approvalId: approval.id,
      organizationId: approval.organizationId,
      workspaceId: approval.workspaceId,
      editedReply: input.editedReply,
      reviewerId: input.userId,
      idempotencyKey: `approval_${approval.id}`,
      overrideTakeover: input.overrideTakeover,
      appendText,
    });
    // It is pending again, so the reply isn't lost and can be retried
    if (!result.delivered && !result.outcomeUnknown && !result.requiresConnection) {
      throw new AppError(502, 'SEND_FAILED', result.deliveryNote ?? 'The reply was not sent.');
    }
    if (result.delivered && bookedId) await markDetailsSent(bookedId);
    if (result.delivered || result.outcomeUnknown) {
      await reopenIfReviewed(prisma, approval.conversationId);
      await resolveNotifications(`approval_${approval.conversationId}`);
    }
    announceThreadChange(approval);
    return result;
  } finally {
    beingSent.delete(input.approvalId);
  }
}
