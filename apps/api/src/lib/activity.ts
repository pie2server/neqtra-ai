import { prisma, type Prisma } from '@neqtra/database';
import { realtimeBus } from './realtime.js';

export interface RecordActivityInput {
  organizationId: string;
  workspaceId: string;
  actorId?: string | null;
  leadId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
  eventType:
    | 'LEAD_CREATED'
    | 'LEAD_UPDATED'
    | 'LEAD_MERGED'
    | 'CONTACT_CREATED'
    | 'CONTACT_UPDATED'
    | 'MESSAGE_RECEIVED'
    | 'MESSAGE_SENT'
    | 'MESSAGE_DELIVERED'
    | 'MESSAGE_FAILED'
    | 'CONVERSATION_CREATED'
    | 'CONVERSATION_ASSIGNED'
    | 'STATUS_CHANGED'
    | 'PIPELINE_STAGE_CHANGED'
    | 'NOTE_ADDED'
    | 'MEETING_CREATED'
    | 'MEETING_NO_SHOW'
    | 'MEETING_RESCHEDULED'
    | 'FOLLOW_UP_CREATED'
    | 'TEAM_MEMBER_ASSIGNED';
  title: string;
  description?: string;
  metadata?: Prisma.InputJsonValue;
}

export async function recordActivityEvent(input: RecordActivityInput) {
  const event = await prisma.activityEvent.create({
    data: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      actorId: input.actorId ?? null,
      leadId: input.leadId ?? null,
      contactId: input.contactId ?? null,
      conversationId: input.conversationId ?? null,
      eventType: input.eventType,
      title: input.title,
      description: input.description ?? null,
      metadata: input.metadata,
    },
    include: {
      actor: { select: { id: true, fullName: true, email: true } },
    },
  });

  realtimeBus.emit(
    input.organizationId,
    'activity.created',
    {
      id: event.id,
      eventType: event.eventType,
      title: event.title,
      leadId: event.leadId,
      conversationId: event.conversationId,
      contactId: event.contactId,
    },
    input.workspaceId
  );

  return event;
}
