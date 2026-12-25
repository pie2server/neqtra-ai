import { prisma } from '@neqtra/database';
import { hasPermission, type Permission } from '@neqtra/types';
import { signApproveToken } from '../../lib/jwt.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import type { IngestedEmail } from '../inbox/ingest.js';
import { pushToUsers, type PushType } from './push.js';

const MAX_SEPARATE_EMAILS = 3;
/** Push services refuse more than 4 KB, and a letter can take three bytes. */
const MAX_BODY = 800;

interface NotifyInput {
  organizationId: string;
  workspaceId: string | null;
  type: PushType;
  title: string;
  body: string;
  linkUrl: string;
  tag?: string;
  /** What it is about. While that alert is open, the same one isn't sent again. */
  dedupeKey?: string;
  /** Only these members. With a permission: whoever has it, if none of these do. */
  userIds?: string[];
  /** Only members who may do this. */
  permission?: Permission;
  /** The AI reply that can be approved from the notification itself. */
  approvalId?: string;
  /** Whoever caused it doesn't need to hear about it. */
  exceptUserId?: string | null;
  /** Also list it under the bell. */
  inApp?: boolean;
}

/**
 * Tells members in the app and on their devices. Returns how many people that were.
 * Never throws: the work it reports on has already happened and must not fail because of it.
 */
export async function notifyMembers(input: NotifyInput): Promise<number> {
  try {
    return await tellMembers(input);
  } catch (err) {
    logger.error({ err, type: input.type }, 'Could not notify members');
    return 0;
  }
}

async function tellMembers(input: NotifyInput): Promise<number> {
  const { organizationId, workspaceId, type, title, body, linkUrl, approvalId, dedupeKey } = input;
  const tag = input.tag ?? dedupeKey;
  const members = await prisma.organizationMember.findMany({
    where: { organizationId },
    select: { userId: true, role: true },
  });
  const allowed = members
    .filter((m) => !input.permission || hasPermission(m.role, input.permission))
    .filter((m) => m.userId !== input.exceptUserId)
    .map((m) => m.userId);
  const wanted = input.userIds ? allowed.filter((id) => input.userIds!.includes(id)) : allowed;
  // Someone has to handle it when the person it belongs to can't
  let userIds = wanted.length || !input.permission ? wanted : allowed;
  const rows = new Map<string, string>();
  if (input.inApp !== false) {
    const created = await prisma.notification.createManyAndReturn({
      data: userIds.map((userId) => ({
        organizationId,
        workspaceId,
        userId,
        type,
        title,
        body,
        linkUrl,
        dedupeKey,
      })),
      select: { id: true, userId: true },
      skipDuplicates: true,
    });
    for (const row of created) rows.set(row.userId, row.id);
    userIds = [...rows.keys()];
    realtimeBus.emit(organizationId, 'notification.updated', {});
  }
  // Not awaited: a slow push service must not hold up the work that led to this
  pushToUsers(userIds, type, (device) => ({
    title,
    body: body.slice(0, MAX_BODY),
    // The device may have another workspace open, so the link says which one it needs
    url: `/app/open?${new URLSearchParams({
      workspace: workspaceId ?? '',
      to: linkUrl,
      seen: rows.get(device.userId) ?? '',
    })}`,
    tag,
    ...(approvalId ? { approveToken: signApproveToken({ approvalId, deviceId: device.id }) } : {}),
  })).catch((err) => logger.error({ err }, 'Push notifications failed'));
  return userIds.length;
}

/** It's dealt with: marks the alert read for everyone, and lets a new one through next time. */
export async function resolveNotifications(dedupeKey: string): Promise<void> {
  try {
    await closeAlerts(dedupeKey);
  } catch (err) {
    logger.error({ err, dedupeKey }, 'Could not close notifications');
  }
}

async function closeAlerts(dedupeKey: string): Promise<void> {
  const open = await prisma.notification.findMany({
    where: { dedupeKey },
    select: { organizationId: true },
  });
  if (!open.length) return;
  await prisma.notification.updateMany({
    where: { dedupeKey, readAt: null },
    data: { readAt: new Date() },
  });
  await prisma.notification.updateMany({ where: { dedupeKey }, data: { dedupeKey: null } });
  realtimeBus.emit(open[0].organizationId, 'notification.updated', {});
}

/** For things that can go wrong over and over: one alert a day is enough. */
export const oncePerDay = (key: string) => `${key}_${new Date().toISOString().slice(0, 10)}`;

/** The bell stays quiet, since the inbox already counts unread mail. */
export async function notifyNewEmails(emails: IngestedEmail[]): Promise<void> {
  if (!emails.length) return;
  const { organizationId, workspaceId } = emails[0];
  const conversations = await prisma.conversation.findMany({
    where: {
      id: { in: emails.filter((e) => !e.isBulk).map((e) => e.conversationId) },
      folder: 'INBOX',
      status: { not: 'ARCHIVED' },
      // Already read in Gmail or Outlook
      unreadCount: { gt: 0 },
    },
    include: { contact: { select: { firstName: true, lastName: true } } },
  });
  const base = {
    organizationId,
    workspaceId,
    permission: 'inbox:read',
    type: 'EMAIL',
    inApp: false,
  } as const;
  if (conversations.length > MAX_SEPARATE_EMAILS) {
    await notifyMembers({
      ...base,
      title: `${conversations.length} new ${conversations.every((c) => c.channel === 'email') ? 'emails' : 'messages'}`,
      body: conversations.map((c) => c.contact.firstName).join(', '),
      linkUrl: '/app/inbox',
      tag: 'new-emails',
    });
    return;
  }
  for (const c of conversations) {
    await notifyMembers({
      ...base,
      title: `${c.contact.firstName} ${c.contact.lastName ?? ''}`.trim(),
      body: c.subject || (c.channel === 'linkedin' ? 'New LinkedIn message' : 'New email'),
      linkUrl: `/app/inbox?conversation=${c.id}`,
      userIds: c.assignedToId ? [c.assignedToId] : undefined,
      tag: c.id,
    });
  }
}
