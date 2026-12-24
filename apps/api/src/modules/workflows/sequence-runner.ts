import crypto from 'node:crypto';
import { prisma } from '@neqtra/database';
import { recordActivityEvent } from '../../lib/activity.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';
import { sendHumanMessage } from '../messaging/human-send.js';
import {
  pickNextRotatedMailbox,
  resolveOutboundMergeTags,
} from './outbound-rotation.js';

export interface SequenceRunSummary {
  processed: number;
  sent: number;
  stopped: number;
  deferred: number;
  completed: number;
  details: Array<{
    enrollmentId: string;
    sequenceName: string;
    contactEmail: string | null;
    stepOrder: number;
    channel: string;
    outcome: 'SENT' | 'STOPPED' | 'DEFERRED' | 'COMPLETED' | 'TASK_CREATED' | 'FAILED';
    reason?: string;
    mailbox?: string;
  }>;
}

/**
 * Processes all due ACTIVE omnichannel sequence enrollments in a workspace.
 * Enforces stop conditions (opt-out, reply received, meeting booked) and
 * mailbox rotation daily send caps before dispatching each step.
 */
export async function processDueSequenceSteps(input: {
  organizationId: string;
  workspaceId: string;
  actorUserId: string | null;
  sequenceId?: string;
  limit?: number;
}): Promise<SequenceRunSummary> {
  const now = new Date();
  const dueEnrollments = await prisma.workflowEnrollment.findMany({
    where: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      status: 'ACTIVE',
      nextRunAt: { lte: now },
      ...(input.sequenceId ? { sequenceId: input.sequenceId } : {}),
      sequence: { status: 'ACTIVE' },
    },
    include: {
      sequence: {
        include: {
          steps: { orderBy: { stepOrder: 'asc' } },
        },
      },
    },
    orderBy: { nextRunAt: 'asc' },
    take: Math.min(50, Math.max(1, input.limit ?? 25)),
  });

  const summary: SequenceRunSummary = {
    processed: 0,
    sent: 0,
    stopped: 0,
    deferred: 0,
    completed: 0,
    details: [],
  };

  for (const enrollment of dueEnrollments) {
    // Reserve the step, so that a second run at the same moment doesn't repeat it. A step that
    // fails, or whose server stops half way, is due again when the reservation ends.
    const reserved = await prisma.workflowEnrollment.updateMany({
      where: { id: enrollment.id, status: 'ACTIVE', nextRunAt: enrollment.nextRunAt },
      data: { nextRunAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    if (!reserved.count) continue;
    summary.processed += 1;
    const contact = await prisma.contact.findFirst({
      where: {
        id: enrollment.contactId,
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        deletedAt: null,
      },
    });

    if (!contact) {
      await prisma.workflowEnrollment.update({
        where: { id: enrollment.id },
        data: { status: 'STOPPED', stopReason: 'CONTACT_DELETED', completedAt: now },
      });
      summary.stopped += 1;
      continue;
    }

    // 1. Stop condition: Opt-out / Unsubscribed
    if (enrollment.sequence.respectOptOut && contact.optedOut) {
      await prisma.workflowEnrollment.update({
        where: { id: enrollment.id },
        data: { status: 'STOPPED', stopReason: 'OPTED_OUT', completedAt: now },
      });
      summary.stopped += 1;
      summary.details.push({
        enrollmentId: enrollment.id,
        sequenceName: enrollment.sequence.name,
        contactEmail: contact.email,
        stepOrder: enrollment.currentStep,
        channel: 'none',
        outcome: 'STOPPED',
        reason: 'Contact opted out',
      });
      continue;
    }

    // 2. Stop condition: Reply received since enrollment
    if (enrollment.sequence.stopOnReply) {
      const inboundReply = await prisma.message.findFirst({
        where: {
          organizationId: input.organizationId,
          direction: 'INBOUND',
          sentAt: { gt: enrollment.enrolledAt },
          conversation: { workspaceId: input.workspaceId, contactId: contact.id },
        },
        select: { id: true },
      });
      if (inboundReply) {
        await prisma.workflowEnrollment.update({
          where: { id: enrollment.id },
          data: { status: 'STOPPED', stopReason: 'REPLIED', completedAt: now },
        });
        summary.stopped += 1;
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: contact.email,
          stepOrder: enrollment.currentStep,
          channel: 'none',
          outcome: 'STOPPED',
          reason: 'Prospect replied',
        });
        continue;
      }
    }

    // 3. Stop condition: Meeting booked since enrollment
    if (enrollment.sequence.stopOnMeeting) {
      const bookedMeeting = await prisma.meeting.findFirst({
        where: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          OR: [
            // Without the check, a phone-only contact would match every meeting that has no guest email
            ...(contact.email ? [{ guestEmail: contact.email }] : []),
            ...(enrollment.leadId ? [{ leadId: enrollment.leadId }] : []),
          ],
          createdAt: { gt: enrollment.enrolledAt },
          status: { in: ['PROPOSED', 'CONFIRMED', 'COMPLETED', 'RESCHEDULED'] },
        },
        select: { id: true },
      });
      if (bookedMeeting) {
        await prisma.workflowEnrollment.update({
          where: { id: enrollment.id },
          data: { status: 'STOPPED', stopReason: 'MEETING_BOOKED', completedAt: now },
        });
        summary.stopped += 1;
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: contact.email,
          stepOrder: enrollment.currentStep,
          channel: 'none',
          outcome: 'STOPPED',
          reason: 'Meeting booked',
        });
        continue;
      }
    }

    const step = enrollment.sequence.steps[enrollment.currentStep];
    if (!step) {
      await prisma.workflowEnrollment.update({
        where: { id: enrollment.id },
        data: { status: 'COMPLETED', completedAt: now, nextRunAt: null },
      });
      summary.completed += 1;
      continue;
    }

    const renderedBody = resolveOutboundMergeTags(step.bodyTemplate, contact);
    const renderedSubject = step.subject
      ? resolveOutboundMergeTags(step.subject, contact)
      : enrollment.sequence.name;

    // Dispatch by channel
    if (step.channel === 'email') {
      if (!contact.email) {
        await prisma.workflowEnrollment.update({
          where: { id: enrollment.id },
          data: { status: 'STOPPED', stopReason: 'NO_EMAIL', completedAt: now },
        });
        summary.stopped += 1;
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: null,
          stepOrder: step.stepOrder,
          channel: 'email',
          outcome: 'STOPPED',
          reason: 'Contact has no email address',
        });
        continue;
      }
      const mailbox = await pickNextRotatedMailbox(input.organizationId, input.workspaceId);
      if (!mailbox) {
        // Defer by 1 hour when daily send caps are exhausted or no mailbox is connected
        await prisma.workflowEnrollment.update({
          where: { id: enrollment.id },
          data: { nextRunAt: new Date(Date.now() + 60 * 60 * 1000) },
        });
        summary.deferred += 1;
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: contact.email,
          stepOrder: step.stepOrder,
          channel: 'email',
          outcome: 'DEFERRED',
          reason: 'All connected mailboxes hit daily cap (or none connected)',
        });
        continue;
      }

      // Reuse or create email conversation
      let conversation = await prisma.conversation.findFirst({
        where: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          contactId: contact.id,
          channel: 'email',
          status: { notIn: ['CLOSED', 'ARCHIVED'] },
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (!conversation) {
        conversation = await prisma.conversation.create({
          data: {
            organizationId: input.organizationId,
            workspaceId: input.workspaceId,
            contactId: contact.id,
            channel: 'email',
            subject: renderedSubject,
            status: 'WAITING_FOR_CUSTOMER',
            folder: 'INBOX',
          },
        });
      }

      try {
        await sendHumanMessage({
          conversationId: conversation.id,
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          source: 'MANUAL',
          senderUserId: input.actorUserId,
          bodyText: renderedBody,
          idempotencyKey: `seq-${enrollment.id}-step-${step.stepOrder}`,
        });
        summary.sent += 1;
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: contact.email,
          stepOrder: step.stepOrder,
          channel: 'email',
          outcome: 'SENT',
          mailbox: mailbox.displayName,
        });
      } catch (err) {
        summary.details.push({
          enrollmentId: enrollment.id,
          sequenceName: enrollment.sequence.name,
          contactEmail: contact.email,
          stepOrder: step.stepOrder,
          channel: 'email',
          outcome: 'FAILED',
          reason: err instanceof Error ? err.message : 'Email dispatch failed',
        });
        continue;
      }
    } else if (step.channel === 'voice_call') {
      // Create Smart Dialer CallbackTask if a DialerLead exists, plus FollowUp/Notification
      const dialerLead = await prisma.dialerLead.findFirst({
        where: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          contactId: contact.id,
        },
        select: { id: true },
      });

      if (dialerLead) {
        await prisma.callbackTask.create({
          data: {
            organizationId: input.organizationId,
            workspaceId: input.workspaceId,
            dialerLeadId: dialerLead.id,
            assignedUserId: input.actorUserId,
            scheduledFor: now,
            notes: `[Sequence: ${enrollment.sequence.name} · Step ${step.stepOrder + 1}] ${renderedBody}`,
            status: 'PENDING',
          },
        });
      }

      await recordActivityEvent({
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        actorId: input.actorUserId,
        contactId: contact.id,
        leadId: enrollment.leadId,
        eventType: 'FOLLOW_UP_CREATED',
        title: `Smart Dialer call queued (${enrollment.sequence.name})`,
        description: renderedBody.slice(0, 160),
      });

      await notifyMembers({
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        type: 'WORKFLOW_ALERT',
        title: `Sequence call due: ${contact.firstName} ${contact.lastName ?? ''}`.trim(),
        body: renderedBody.slice(0, 140),
        linkUrl: '/app/smart-dialer',
        dedupeKey: `seq-call-${enrollment.id}-${step.stepOrder}-${crypto.randomBytes(3).toString('hex')}`,
      }).catch(() => {});

      summary.sent += 1;
      summary.details.push({
        enrollmentId: enrollment.id,
        sequenceName: enrollment.sequence.name,
        contactEmail: contact.email,
        stepOrder: step.stepOrder,
        channel: 'voice_call',
        outcome: 'TASK_CREATED',
        reason: dialerLead ? 'Queued in Smart Dialer Callback Tasks' : 'Logged call task & notified SDR',
      });
    } else {
      // linkedin or whatsapp: create/update channel thread & record task for rep
      let conversation = await prisma.conversation.findFirst({
        where: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          contactId: contact.id,
          channel: step.channel,
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (!conversation) {
        conversation = await prisma.conversation.create({
          data: {
            organizationId: input.organizationId,
            workspaceId: input.workspaceId,
            contactId: contact.id,
            channel: step.channel,
            subject: renderedSubject,
            status: 'FOLLOW_UP_REQUIRED',
            folder: 'INBOX',
          },
        });
      }
      await prisma.message.create({
        data: {
          organizationId: input.organizationId,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          senderType: 'AI_AGENT',
          deliveryStatus: 'DRAFT',
          bodyText: renderedBody,
          sentAt: now,
        },
      });
      await recordActivityEvent({
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        actorId: input.actorUserId,
        contactId: contact.id,
        conversationId: conversation.id,
        leadId: enrollment.leadId,
        eventType: 'FOLLOW_UP_CREATED',
        title: `${step.channel === 'linkedin' ? 'LinkedIn' : 'WhatsApp'} step ready (${enrollment.sequence.name})`,
        description: renderedBody.slice(0, 140),
      });
      summary.sent += 1;
      summary.details.push({
        enrollmentId: enrollment.id,
        sequenceName: enrollment.sequence.name,
        contactEmail: contact.email,
        stepOrder: step.stepOrder,
        channel: step.channel,
        outcome: 'TASK_CREATED',
        reason: `Drafted ${step.channel} touchpoint in Inbox`,
      });
    }

    // Advance enrollment to next step or complete
    const nextStep = enrollment.sequence.steps[enrollment.currentStep + 1];
    if (nextStep) {
      await prisma.workflowEnrollment.update({
        where: { id: enrollment.id },
        data: {
          currentStep: enrollment.currentStep + 1,
          nextRunAt: new Date(Date.now() + Math.max(0, nextStep.delayDays) * 86_400_000),
        },
      });
    } else {
      await prisma.workflowEnrollment.update({
        where: { id: enrollment.id },
        data: {
          currentStep: enrollment.currentStep + 1,
          status: 'COMPLETED',
          completedAt: now,
          nextRunAt: null,
        },
      });
      summary.completed += 1;
    }
  }

  realtimeBus.emit(
    input.organizationId,
    'workflow.updated',
    { type: 'sequences.processed', ...summary },
    input.workspaceId
  );

  return summary;
}
