import { prisma, type Meeting, type Prisma } from '@neqtra/database';
import { env } from '../../config/env.js';
import { getChannelAdapter } from '../../lib/adapters.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';

/** False while the app only runs on someone's own computer: customers couldn't open the link. */
export const isPublicApp = !/^(localhost|127\.|10\.|192\.168\.|0\.0\.0\.0|\[)|\.(local|lan)$/.test(
  new URL(env.APP_URL).hostname
);

export const bookingUrl = (slug: string) => `${env.APP_URL.replace(/\/$/, '')}/book/${slug}`;

/** What a customer may know about the person they will meet. */
export const contactSelect = {
  fullName: true,
  jobTitle: true,
  email: true,
  phone: true,
} satisfies Prisma.UserSelect;
export type MeetingContact = Prisma.UserGetPayload<{ select: typeof contactSelect }>;

export function findContact(hostId: string | null): Promise<MeetingContact | null> {
  return hostId
    ? prisma.user.findUnique({ where: { id: hostId }, select: contactSelect })
    : Promise.resolve(null);
}

export const nameAndRole = (contact: MeetingContact) =>
  [contact.fullName, contact.jobTitle].filter(Boolean).join(', ');

const contactLines = (contact: MeetingContact | null) =>
  contact
    ? [
        `You will speak with: ${nameAndRole(contact)}`,
        `Email: ${contact.email}`,
        contact.phone && `Phone: ${contact.phone}`,
      ]
    : [];

const manageLine = (manageToken: string | null) =>
  manageToken && isPublicApp
    ? `Need to change or cancel? ${bookingUrl(`manage/${manageToken}`)}`
    : '';

const lines = (...all: Array<string | null | undefined | false>) => all.filter(Boolean).join('\n');

/** The text of the calendar event, which Google also puts in its invitation. */
export const eventDescription = (contact: MeetingContact | null, manageToken: string | null) =>
  lines(...contactLines(contact), manageLine(manageToken));

/** The link and the person, to put below an email about the meeting. Empty without a link. */
export async function meetingDetails(meeting: Meeting): Promise<string> {
  if (!meeting.meetingUrl) return '';
  return lines(
    `Join the video call: ${meeting.meetingUrl}`,
    ...contactLines(await findContact(meeting.hostId)),
    manageLine(meeting.manageToken)
  );
}

/** The details went out as part of a reply. */
export const markDetailsSent = (id: string) =>
  prisma.meeting.update({ where: { id }, data: { detailsSentAt: new Date() } });

export const describeWhen = (meeting: Meeting) => {
  const timezone = meeting.guestTimezone ?? meeting.timezone;
  const when = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(meeting.startTime);
  return `${when} (${timezone.replaceAll('_', ' ')})`;
};

export type DetailsOutcome = 'sent' | 'already_sent' | 'nothing_to_send' | 'no_mailbox' | 'failed';

/**
 * Emails the customer the meeting link and who they will speak with, from the connected mailbox.
 * Happens once per meeting unless `again` is set. Never throws: the meeting itself stands.
 */
export async function sendMeetingDetails(
  meetingId: string,
  { again = false, actorId = null }: { again?: boolean; actorId?: string | null } = {}
): Promise<{ outcome: DetailsOutcome; error?: string }> {
  // Whoever marks it first sends it
  const previous = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: { detailsSentAt: true },
  });
  const claimed = await prisma.meeting.updateMany({
    where: {
      id: meetingId,
      status: 'CONFIRMED',
      meetingUrl: { not: null },
      guestEmail: { not: null },
      endTime: { gt: new Date() },
      detailsSentAt: again ? (previous?.detailsSentAt ?? null) : null,
    },
    data: { detailsSentAt: new Date() },
  });
  if (!claimed.count) {
    return { outcome: previous?.detailsSentAt ? 'already_sent' : 'nothing_to_send' };
  }

  let error = 'Your email provider did not accept it.';
  let requiresConnection = false;
  try {
    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: meetingId },
      include: {
        meetingType: { select: { name: true } },
        workspace: { select: { organization: { select: { name: true } } } },
        conversation: { include: { contact: { select: { email: true } } } },
      },
    });
    const { organizationId, workspaceId } = meeting;
    // In the conversation it was booked from, unless it is for somebody else
    const thread =
      meeting.conversation?.channel.toLowerCase() === 'email' &&
      meeting.conversation.contact.email?.toLowerCase() === meeting.guestEmail
        ? meeting.conversation
        : null;
    const name = meeting.meetingType?.name ?? meeting.title;
    const bodyText = [
      `Hi ${meeting.guestName ?? 'there'},`,
      `Here are the details of our meeting.`,
      `${name}\n${describeWhen(meeting)}`,
      await meetingDetails(meeting),
      `See you then!\n${meeting.workspace.organization.name}`,
    ].join('\n\n');
    const idempotencyKey = `meeting-details_${meetingId}_${Date.now()}`;
    const result = await getChannelAdapter('email').sendMessage({
      organizationId,
      workspaceId,
      channel: 'email',
      recipientAddress: meeting.guestEmail!,
      subject: thread?.subject ?? `Your meeting link: ${name}, ${describeWhen(meeting)}`,
      bodyText,
      conversationId: thread?.id,
      threadId: thread?.externalThreadId ?? undefined,
      automated: true,
      idempotencyKey,
    });
    if (result.delivered) {
      if (thread) {
        const message = await prisma.message.create({
          data: {
            organizationId,
            conversationId: thread.id,
            senderType: actorId ? 'HUMAN_AGENT' : 'SYSTEM',
            senderUserId: actorId,
            direction: 'OUTBOUND',
            recipientAddress: meeting.guestEmail,
            providerName: result.providerName,
            externalMessageId: result.externalMessageId ?? null,
            bodyText,
            deliveryStatus: 'SENT',
            idempotencyKey,
          },
        });
        realtimeBus.emit(
          organizationId,
          'message.created',
          { conversationId: thread.id, messageId: message.id, direction: 'OUTBOUND' },
          workspaceId
        );
      }
      realtimeBus.emit(organizationId, 'meeting.updated', { meetingId }, workspaceId);
      return { outcome: 'sent' };
    }
    error = result.errorMessage ?? error;
    requiresConnection = result.requiresConnection;
  } catch (err) {
    logger.error({ err, meetingId }, 'Meeting details were not sent');
  }

  const meeting = await prisma.meeting.update({
    where: { id: meetingId },
    data: { detailsSentAt: previous?.detailsSentAt ?? null },
  });
  // Google's own invitation has the link too, so a missing mailbox is not a problem to report
  if (requiresConnection) return { outcome: 'no_mailbox', error };
  if (!actorId) {
    await notifyMembers({
      organizationId: meeting.organizationId,
      workspaceId: meeting.workspaceId,
      userIds: meeting.hostId ? [meeting.hostId] : undefined,
      permission: 'meetings:write',
      type: 'PROBLEM',
      title: `Meeting link to ${meeting.guestName ?? meeting.guestEmail} was not sent`,
      body: `${meeting.title}. ${error}`,
      linkUrl: '/app/meetings',
    });
  }
  return { outcome: 'failed', error };
}
