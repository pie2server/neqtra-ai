import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';

export interface RotatedMailboxSlot {
  id: string;
  displayName: string;
  provider: string;
  dailySendLimit: number;
  sentToday: number;
  remainingToday: number;
  utilizationPct: number;
  healthStatus: 'READY' | 'NEAR_CAP' | 'CAPPED' | 'PAUSED_BOUNCE';
  pauseReason?: string | null;
}

export interface MailboxRotationPool {
  totalMailboxes: number;
  activeMailboxes: number;
  totalDailyCapacity: number;
  totalSentToday: number;
  totalRemainingToday: number;
  mailboxes: RotatedMailboxSlot[];
}

const EMAIL_PROVIDERS = ['GMAIL', 'OUTLOOK', 'SMTP_IMAP'] as const;
const DEFAULT_DAILY_CAP = 50;

function extractDailyCap(config: unknown): number {
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const raw = Number((config as Record<string, unknown>).dailySendLimit);
    if (Number.isFinite(raw) && raw >= 5 && raw <= 500) {
      return Math.round(raw);
    }
  }
  return DEFAULT_DAILY_CAP;
}

/**
 * Computes the live outbound mailbox rotation pool for a workspace, including
 * per-mailbox 24-hour send counts and remaining daily capacity.
 */
export async function getMailboxRotationPool(
  organizationId: string,
  workspaceId: string
): Promise<MailboxRotationPool> {
  const since = new Date(Date.now() - 86_400_000);

  const [integrations, outboundMessages] = await Promise.all([
    prisma.integration.findMany({
      where: {
        organizationId,
        workspaceId,
        provider: { in: [...EMAIL_PROVIDERS] },
        status: 'CONNECTED',
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        displayName: true,
        provider: true,
        settings: true,
      },
    }),
    prisma.message.findMany({
      where: {
        organizationId,
        conversation: { workspaceId, channel: 'email' },
        direction: 'OUTBOUND',
        deliveryStatus: { in: ['SENT', 'DELIVERED'] },
        sentAt: { gte: since },
      },
      select: {
        id: true,
        providerName: true,
        metadata: true,
      },
    }),
  ]);

  // Tally sends per integration id (using metadata.integrationId when present, else distributing by providerName)
  const sentByIntegration = new Map<string, number>();
  for (const m of outboundMessages) {
    const meta =
      m.metadata && typeof m.metadata === 'object' && !Array.isArray(m.metadata)
        ? (m.metadata as Record<string, unknown>)
        : null;
    const explicitId = typeof meta?.integrationId === 'string' ? meta.integrationId : null;
    if (explicitId && integrations.some((i) => i.id === explicitId)) {
      sentByIntegration.set(explicitId, (sentByIntegration.get(explicitId) ?? 0) + 1);
      continue;
    }
    const providerKey = (m.providerName ?? '').toUpperCase();
    const match =
      integrations.find((i) => i.provider === providerKey) ??
      integrations[0];
    if (match) {
      sentByIntegration.set(match.id, (sentByIntegration.get(match.id) ?? 0) + 1);
    }
  }

  const mailboxes: RotatedMailboxSlot[] = integrations.map((i) => {
    const settingsObj =
      i.settings && typeof i.settings === 'object' && !Array.isArray(i.settings)
        ? (i.settings as Record<string, unknown>)
        : {};
    const pausedByBounce = settingsObj.outboundPausedByBounceGuard === true;
    const pauseReason =
      typeof settingsObj.outboundPausedReason === 'string' ? settingsObj.outboundPausedReason : null;
    const dailySendLimit = extractDailyCap(i.settings);
    const sentToday = sentByIntegration.get(i.id) ?? 0;
    const remainingToday = pausedByBounce ? 0 : Math.max(0, dailySendLimit - sentToday);
    const utilizationPct = Math.min(100, Math.round((sentToday / dailySendLimit) * 100));
    const healthStatus: RotatedMailboxSlot['healthStatus'] = pausedByBounce
      ? 'PAUSED_BOUNCE'
      : remainingToday === 0
        ? 'CAPPED'
        : utilizationPct >= 80
          ? 'NEAR_CAP'
          : 'READY';
    return {
      id: i.id,
      displayName: i.displayName,
      provider: i.provider,
      dailySendLimit,
      sentToday,
      remainingToday,
      utilizationPct,
      healthStatus,
      pauseReason,
    };
  });

  const totalDailyCapacity = mailboxes.reduce((sum, m) => sum + m.dailySendLimit, 0);
  const totalSentToday = mailboxes.reduce((sum, m) => sum + m.sentToday, 0);
  const totalRemainingToday = mailboxes.reduce((sum, m) => sum + m.remainingToday, 0);

  return {
    totalMailboxes: mailboxes.length,
    activeMailboxes: mailboxes.filter((m) => m.remainingToday > 0).length,
    totalDailyCapacity,
    totalSentToday,
    totalRemainingToday,
    mailboxes,
  };
}

/**
 * Picks the least-utilized connected mailbox that still has remaining daily capacity.
 * Returns null if no mailbox is connected or all mailboxes have hit their daily cap.
 */
export async function pickNextRotatedMailbox(
  organizationId: string,
  workspaceId: string
): Promise<RotatedMailboxSlot | null> {
  const pool = await getMailboxRotationPool(organizationId, workspaceId);
  const available = pool.mailboxes
    .filter((m) => m.remainingToday > 0)
    .sort((a, b) => a.utilizationPct - b.utilizationPct || a.sentToday - b.sentToday);
  return available[0] ?? null;
}

/**
 * Updates a connected mailbox's daily send cap (stored in Integration.config.dailySendLimit).
 */
export async function updateMailboxDailyCap(
  organizationId: string,
  workspaceId: string,
  integrationId: string,
  dailySendLimit: number
): Promise<{ id: string; dailySendLimit: number }> {
  const existing = await prisma.integration.findFirst({
    where: {
      id: integrationId,
      organizationId,
      workspaceId,
      provider: { in: [...EMAIL_PROVIDERS] },
    },
    select: { id: true, settings: true },
  });
  if (!existing) throw new NotFoundError('Mailbox integration');

  const clamped = Math.max(5, Math.min(500, Math.round(dailySendLimit)));
  const prevSettings =
    existing.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings)
      ? (existing.settings as Record<string, unknown>)
      : {};

  await prisma.integration.update({
    where: { id: existing.id },
    data: {
      settings: { ...prevSettings, dailySendLimit: clamped } as unknown as Prisma.InputJsonValue,
    },
  });

  return { id: existing.id, dailySendLimit: clamped };
}

/**
 * Clears the bounce-rate circuit breaker on a mailbox after the user fixes DNS / list hygiene.
 */
export async function resumeMailboxFromBounceGuard(
  organizationId: string,
  workspaceId: string,
  integrationId: string
): Promise<{ id: string; resumed: boolean }> {
  const existing = await prisma.integration.findFirst({
    where: {
      id: integrationId,
      organizationId,
      workspaceId,
      provider: { in: [...EMAIL_PROVIDERS] },
    },
    select: { id: true, settings: true },
  });
  if (!existing) throw new NotFoundError('Mailbox integration');

  const prevSettings =
    existing.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings)
      ? (existing.settings as Record<string, unknown>)
      : {};

  await prisma.integration.update({
    where: { id: existing.id },
    data: {
      settings: {
        ...prevSettings,
        outboundPausedByBounceGuard: false,
        outboundPausedReason: null,
        outboundPausedAt: null,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return { id: existing.id, resumed: true };
}

/**
 * 24/7 Bounce-Rate Circuit Breaker:
 * Scans all connected email mailboxes across workspaces over the last 24 hours.
 * If a workspace has >= 10 outbound emails and > 3% bounce rate, pauses outbound rotation
 * for affected mailboxes and alerts the team before sender reputation is damaged.
 */
export async function runBounceRateCircuitBreaker(maxBounceRate = 0.03): Promise<{
  checkedMailboxes: number;
  pausedMailboxes: number;
}> {
  const since = new Date(Date.now() - 86_400_000);
  const integrations = await prisma.integration.findMany({
    where: {
      provider: { in: [...EMAIL_PROVIDERS] },
      status: 'CONNECTED',
    },
    select: {
      id: true,
      organizationId: true,
      workspaceId: true,
      displayName: true,
      provider: true,
      settings: true,
    },
  });

  let pausedMailboxes = 0;

  // Group connected mailboxes by workspace so we only query messages once per workspace
  const byWorkspace = new Map<string, typeof integrations>();
  for (const integ of integrations) {
    const key = `${integ.organizationId}:${integ.workspaceId}`;
    const list = byWorkspace.get(key) ?? [];
    list.push(integ);
    byWorkspace.set(key, list);
  }

  for (const wsIntegrations of byWorkspace.values()) {
    const first = wsIntegrations[0];
    if (!first) continue;

    const [deliveredCount, bouncedCount] = await Promise.all([
      prisma.message.count({
        where: {
          organizationId: first.organizationId,
          conversation: { workspaceId: first.workspaceId, channel: 'email' },
          direction: 'OUTBOUND',
          deliveryStatus: { in: ['SENT', 'DELIVERED'] },
          sentAt: { gte: since },
        },
      }),
      prisma.message.count({
        where: {
          organizationId: first.organizationId,
          conversation: { workspaceId: first.workspaceId, channel: 'email' },
          direction: 'OUTBOUND',
          deliveryStatus: 'BOUNCED',
          sentAt: { gte: since },
        },
      }),
    ]);

    const total = deliveredCount + bouncedCount;
    if (total < 10) continue;
    const bounceRate = bouncedCount / total;
    if (bounceRate <= maxBounceRate) continue;

    const pctText = (bounceRate * 100).toFixed(1);
    const reason = `Auto-paused: ${pctText}% bounce rate (${bouncedCount}/${total} bounced in 24h)`;

    for (const integ of wsIntegrations) {
      const prevSettings =
        integ.settings && typeof integ.settings === 'object' && !Array.isArray(integ.settings)
          ? (integ.settings as Record<string, unknown>)
          : {};
      if (prevSettings.outboundPausedByBounceGuard === true) continue;

      await prisma.integration.update({
        where: { id: integ.id },
        data: {
          settings: {
            ...prevSettings,
            outboundPausedByBounceGuard: true,
            outboundPausedReason: reason,
            outboundPausedAt: new Date().toISOString(),
          } as unknown as Prisma.InputJsonValue,
        },
      });
      pausedMailboxes += 1;

      await notifyMembers({
        organizationId: integ.organizationId,
        workspaceId: integ.workspaceId,
        type: 'PROBLEM',
        title: `Mailbox paused by bounce guard: ${integ.displayName}`,
        body: `${reason}. Verify SPF/DKIM/DMARC and list hygiene before resuming.`,
        linkUrl: '/app/mailboxes',
        dedupeKey: `bounce-guard-${integ.id}`,
      }).catch(() => {});

      realtimeBus.emit(
        integ.organizationId,
        'workflow.updated',
        { type: 'mailbox.bounce_guard', integrationId: integ.id, outboundPausedByBounceGuard: true, reason },
        integ.workspaceId
      );
    }
  }

  return { checkedMailboxes: integrations.length, pausedMailboxes };
}

/** Resolves standard {{mergeTag}} tokens for outbound campaign & sequence templates. */
export function resolveOutboundMergeTags(
  template: string,
  contact: {
    firstName: string;
    lastName?: string | null;
    email: string | null;
    company?: string | null;
  }
): string {
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, contact.firstName || 'there')
    .replace(/\{\{\s*lastName\s*\}\}/gi, contact.lastName || '')
    .replace(/\{\{\s*fullName\s*\}\}/gi, `${contact.firstName} ${contact.lastName ?? ''}`.trim() || 'there')
    .replace(/\{\{\s*company\s*\}\}/gi, contact.company || 'your team')
    .replace(/\{\{\s*email\s*\}\}/gi, contact.email ?? '');
}
