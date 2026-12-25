import { prisma, type Prisma } from '@neqtra/database';
import { getChannelAdapter } from '../../lib/adapters.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { bookingUrl, describeWhen, findContact, isPublicApp, nameAndRole } from './details.js';
import { notifyMembers } from '../notifications/notify.js';

const CHECK_EVERY_MS = 60_000;
const MAX_ATTEMPTS = 3;

/** {name}, {meeting}, {time}, {link} and {host} are filled in. */
export const DEFAULT_REMINDER = {
  subject: 'Reminder: {meeting} on {time}',
  text: 'Hi {name},\n\nThis is a reminder of our {meeting} on {time}.\n\nJoin here: {link}\nYou will speak with {host}.\n\nSee you then!',
};

export function findMailbox(workspaceId: string) {
  return prisma.integration.findFirst({
    where: { workspaceId, provider: { in: ['GMAIL', 'OUTLOOK'] }, status: 'CONNECTED' },
    orderBy: { createdAt: 'asc' },
    select: { displayName: true },
  });
}

/** A line about something that doesn't exist, such as a missing video link, is left out. */
export function fillTemplate(template: string, values: Record<string, string | null>): string {
  return template
    .split('\n')
    .filter((line) => !Object.entries(values).some(([k, v]) => !v && line.includes(`{${k}}`)))
    .join('\n')
    .replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all)
    .replace(/\n{3,}/g, '\n\n');
}

type DueMeeting = Prisma.MeetingGetPayload<{ include: { meetingType: true } }>;

/** Whoever saves this row first sends the reminder. A failed one can be claimed again. */
async function claim(meeting: DueMeeting, minutesBefore: number, status = 'SENDING') {
  const key = { meetingId: meeting.id, minutesBefore, startTime: meeting.startTime };
  const created = await prisma.meetingReminder.createMany({
    data: [{ ...key, status }],
    skipDuplicates: true,
  });
  if (created.count) return true;
  const { count } = await prisma.meetingReminder.updateMany({
    where: { ...key, status: 'FAILED', attempts: { lt: MAX_ATTEMPTS } },
    data: { status, attempts: { increment: 1 } },
  });
  return count === 1;
}

export async function sendDueReminders(now = new Date()): Promise<void> {
  const pages = await prisma.bookingPage.findMany({
    where: {
      remindersOn: true,
      workspace: { deletedAt: null, organization: { status: { not: 'SUSPENDED' } } },
    },
  });
  for (const page of pages) {
    const longest = Math.max(0, ...page.reminderMinutes);
    const meetings = await prisma.meeting.findMany({
      where: {
        workspaceId: page.workspaceId,
        status: 'CONFIRMED',
        guestEmail: { not: null },
        startTime: { gt: now, lte: new Date(now.getTime() + longest * 60_000) },
        OR: [{ guestResponse: null }, { guestResponse: { not: 'declined' } }],
      },
      include: { meetingType: true },
    });
    for (const meeting of meetings) {
      const due = page.reminderMinutes
        .filter((minutes) => {
          const at = meeting.startTime.getTime() - minutes * 60_000;
          // Someone who books an hour ahead doesn't need the reminder from the day before
          return at <= now.getTime() && at > meeting.scheduledAt.getTime();
        })
        .sort((a, b) => a - b);
      if (!due.length) continue;
      try {
        // After a pause several can be due at once: send only the latest
        for (const missed of due.slice(1)) await claim(meeting, missed, 'SKIPPED');
        if (await claim(meeting, due[0])) await send(page, meeting, due[0]);
      } catch (err) {
        logger.error({ err, meetingId: meeting.id }, 'Reminder failed');
      }
    }
  }
}

async function send(
  page: Prisma.BookingPageGetPayload<object>,
  meeting: DueMeeting,
  minutesBefore: number
) {
  const { organizationId, workspaceId } = meeting;
  const contact = await findContact(meeting.hostId);
  const values = {
    name: meeting.guestName ?? 'there',
    meeting: meeting.meetingType?.name ?? meeting.title,
    time: describeWhen(meeting),
    link: meeting.meetingUrl,
    host: contact && nameAndRole(contact),
  };
  const manage =
    isPublicApp && meeting.manageToken
      ? `\n\nNeed to change or cancel? ${bookingUrl(`manage/${meeting.manageToken}`)}`
      : '';
  const result = await getChannelAdapter('email').sendMessage({
    organizationId,
    workspaceId,
    channel: 'email',
    recipientAddress: meeting.guestEmail!,
    subject: fillTemplate(page.reminderSubject ?? DEFAULT_REMINDER.subject, values),
    bodyText: fillTemplate(page.reminderText ?? DEFAULT_REMINDER.text, values) + manage,
    automated: true,
    idempotencyKey: `reminder_${meeting.id}_${minutesBefore}_${meeting.startTime.getTime()}`,
  });
  const key = { meetingId: meeting.id, minutesBefore, startTime: meeting.startTime };
  await prisma.meetingReminder.updateMany({
    where: key,
    data: { status: result.delivered ? 'SENT' : 'FAILED' },
  });
  if (!result.delivered) {
    logger.warn({ meetingId: meeting.id, error: result.errorMessage }, 'Reminder was not sent');
    // Earlier failures are tried again first
    if (await prisma.meetingReminder.count({ where: { ...key, attempts: { gte: MAX_ATTEMPTS } } })) {
      await notifyMembers({
        organizationId,
        workspaceId,
        permission: 'meetings:write',
        type: 'PROBLEM',
        title: `Reminder to ${meeting.guestName ?? meeting.guestEmail} was not sent`,
        body: `${meeting.title}. ${result.errorMessage ?? 'Your email provider did not accept it.'}`,
        linkUrl: '/app/meetings',
      });
    }
  }
  realtimeBus.emit(organizationId, 'meeting.updated', { meetingId: meeting.id }, workspaceId);
}

export function startReminders() {
  const run = () =>
    void sendDueReminders()
      .catch((err) => logger.error({ err }, 'Reminder check failed'))
      .finally(() => setTimeout(run, CHECK_EVERY_MS));
  run();
}
