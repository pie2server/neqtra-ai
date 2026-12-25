import { prisma, type Meeting } from '@neqtra/database';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { queueForApproval } from '../ai/reply.service.js';
import { CLOSED_CONVERSATION_STATUSES } from '../messaging/conversation-rules.js';
import { notifyMembers } from '../notifications/notify.js';

interface MeetingFlows {
  noShowEnabled?: boolean;
  noShowTemplate?: string;
  cancelEnabled?: boolean;
  cancelTemplate?: string;
}

/**
 * Writes the message from Settings for a customer who missed or cancelled a meeting. It only ever
 * waits for approval: nothing is sent until a person agrees. Off until someone switches it on.
 */
export async function draftMeetingFollowUp(
  meeting: Meeting,
  reason: 'noShow' | 'cancel'
): Promise<boolean> {
  const { id, organizationId, workspaceId, guestEmail } = meeting;
  try {
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { companyProfile: true },
    });
    const flows = (workspace?.companyProfile as { meetingFlows?: MeetingFlows } | null)
      ?.meetingFlows;
    const template = flows?.[`${reason}Template`]?.trim();
    if (!flows?.[`${reason}Enabled`] || !template) return false;

    const open = { status: { notIn: [...CLOSED_CONVERSATION_STATUSES] } };
    const contact = { contact: { optedOut: false, deletedAt: null } };
    const conversation = await prisma.conversation.findFirst({
      where: meeting.conversationId
        ? { id: meeting.conversationId, workspaceId, ...open, ...contact }
        : {
            workspaceId,
            channel: 'email',
            ...open,
            contact: {
              ...contact.contact,
              email: { equals: guestEmail ?? '', mode: 'insensitive' },
            },
          },
      orderBy: { lastMessageAt: 'desc' },
      include: { contact: { select: { firstName: true } } },
    });
    if (!conversation) return false;

    const { firstName } = conversation.contact;
    const reply = template.replace(/\{\{\s*firstName\s*\}\}/gi, () => firstName);
    const approval = await queueForApproval({
      organizationId,
      workspaceId,
      conversationId: conversation.id,
      agentId: null,
      proposedReply: reply,
      proposal: null,
    });
    await notifyMembers({
      organizationId,
      workspaceId,
      userIds: conversation.assignedToId ? [conversation.assignedToId] : undefined,
      permission: 'inbox:approve',
      approvalId: approval.id,
      type: 'APPROVAL',
      title: `${firstName} ${reason === 'noShow' ? 'missed' : 'cancelled'} a meeting. Send this?`,
      body: reply,
      linkUrl: '/app/agents?tab=approvals',
      tag: conversation.id,
      dedupeKey: `approval_${conversation.id}`,
    });
    realtimeBus.emit(
      organizationId,
      'conversation.updated',
      { conversationId: conversation.id },
      workspaceId
    );
    return true;
  } catch (err) {
    // The meeting itself was already updated, and that must not look like it failed
    logger.error({ err, meetingId: id }, 'Could not draft a meeting follow-up');
    return false;
  }
}
