import { prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { recordActivityEvent } from '../../lib/activity.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';

export type SlaSeverity = 'CRITICAL' | 'BREACHED' | 'WARNING';

export interface SlaAlertItem {
  conversationId: string;
  subject: string | null;
  channel: string;
  priority: string;
  intent: string | null;
  leadScore: number | null;
  waitingMinutes: number;
  severity: SlaSeverity;
  lastInboundAt: string;
  snippet: string;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    company: string | null;
  };
}

export interface SlaReport {
  slaMinutes: number;
  criticalCount: number;
  breachedCount: number;
  warningCount: number;
  totalAlerts: number;
  items: SlaAlertItem[];
}

const HOT_INTENTS = new Set(['MEETING_REQUEST', 'INTERESTED', 'PRICING_INQUIRY']);

/**
 * Evaluates Speed-to-Lead SLA compliance across open Inbox conversations whose
 * latest message is INBOUND and waiting for a human/AI reply.
 */
export async function getWorkspaceSlaAlerts(
  organizationId: string,
  workspaceId: string,
  slaMinutes = 15
): Promise<SlaReport> {
  const clampedMinutes = Math.max(5, Math.min(240, Math.round(slaMinutes)));
  const warningCutoff = new Date(Date.now() - Math.floor(clampedMinutes * 0.7) * 60_000);

  const candidates = await prisma.conversation.findMany({
    where: {
      organizationId,
      workspaceId,
      folder: 'INBOX',
      status: { in: ['OPEN', 'PENDING', 'WAITING_FOR_TEAM', 'AWAITING_APPROVAL', 'FOLLOW_UP_REQUIRED'] },
      lastMessageAt: { lte: warningCutoff },
      contact: { optedOut: false, deletedAt: null },
    },
    include: {
      contact: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          company: true,
          leads: {
            where: { deletedAt: null },
            take: 1,
            select: { score: true },
          },
        },
      },
      messages: {
        where: { deliveryStatus: { notIn: ['DRAFT', 'QUEUED', 'FAILED', 'BOUNCED'] } },
        orderBy: { sentAt: 'desc' },
        take: 1,
        select: { direction: true, sentAt: true, bodyText: true },
      },
    },
    orderBy: { lastMessageAt: 'asc' },
    take: 80,
  });

  const nowMs = Date.now();
  const items: SlaAlertItem[] = [];

  for (const c of candidates) {
    const latest = c.messages[0];
    if (!latest || latest.direction !== 'INBOUND') continue;

    const waitingMinutes = Math.max(1, Math.floor((nowMs - latest.sentAt.getTime()) / 60_000));
    const leadScore = c.contact.leads[0]?.score ?? null;
    const isHot = (c.intent && HOT_INTENTS.has(c.intent)) || (leadScore !== null && leadScore >= 70);

    let severity: SlaSeverity;
    if (waitingMinutes >= clampedMinutes && isHot) {
      severity = 'CRITICAL';
    } else if (waitingMinutes >= clampedMinutes) {
      severity = 'BREACHED';
    } else {
      severity = 'WARNING';
    }

    items.push({
      conversationId: c.id,
      subject: c.subject,
      channel: c.channel,
      priority: c.priority,
      intent: c.intent,
      leadScore,
      waitingMinutes,
      severity,
      lastInboundAt: latest.sentAt.toISOString(),
      snippet: (latest.bodyText ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
      contact: {
        id: c.contact.id,
        firstName: c.contact.firstName,
        lastName: c.contact.lastName,
        email: c.contact.email,
        company: c.contact.company,
      },
    });
  }

  // Sort CRITICAL first, then BREACHED, then WARNING, longest waiting first within each tier
  const rank: Record<SlaSeverity, number> = { CRITICAL: 0, BREACHED: 1, WARNING: 2 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity] || b.waitingMinutes - a.waitingMinutes);

  const limited = items.slice(0, 25);
  return {
    slaMinutes: clampedMinutes,
    criticalCount: limited.filter((i) => i.severity === 'CRITICAL').length,
    breachedCount: limited.filter((i) => i.severity === 'BREACHED').length,
    warningCount: limited.filter((i) => i.severity === 'WARNING').length,
    totalAlerts: limited.length,
    items: limited,
  };
}

/**
 * Escalates an SLA-breached conversation to URGENT priority and notifies the team.
 */
export async function escalateSlaConversation(input: {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
  actorUserId: string;
}) {
  const conv = await prisma.conversation.findFirst({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
    },
    include: {
      contact: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
  });
  if (!conv) throw new NotFoundError('Conversation');

  const updated = await prisma.conversation.update({
    where: { id: conv.id },
    data: { priority: 'URGENT', status: 'WAITING_FOR_TEAM' },
  });

  const name = `${conv.contact.firstName} ${conv.contact.lastName ?? ''}`.trim() || conv.contact.email;

  await recordActivityEvent({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    actorId: input.actorUserId,
    conversationId: conv.id,
    contactId: conv.contact.id,
    eventType: 'STATUS_CHANGED',
    title: `Speed-to-Lead SLA Escalated (${name})`,
    description: 'Conversation marked URGENT due to inbound response SLA breach.',
  });

  await notifyMembers({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    type: 'WORKFLOW_ALERT',
    title: `SLA Breach Escalated: ${name}`,
    body: conv.subject || 'Hot inbound lead is waiting for an immediate response.',
    linkUrl: `/app/inbox?conversation=${conv.id}`,
    dedupeKey: `sla-escalate-${conv.id}`,
  }).catch(() => {});

  realtimeBus.emit(
    input.organizationId,
    'conversation.updated',
    { conversationId: conv.id, priority: 'URGENT', slaEscalated: true },
    input.workspaceId
  );

  return updated;
}

/**
 * 24/7 Background SLA Auto-Escalation Sweep:
 * Scans active workspaces for CRITICAL Speed-to-Lead breaches (hot inbound leads waiting
 * past the SLA threshold that are not yet URGENT) and automatically escalates + notifies the team.
 */
export async function runSlaAutoEscalationSweep(slaMinutes = 15): Promise<{
  workspacesChecked: number;
  escalatedCount: number;
}> {
  const workspaces = await prisma.workspace.findMany({
    where: { deletedAt: null },
    select: { id: true, organizationId: true },
    take: 100,
  });

  let escalatedCount = 0;

  for (const ws of workspaces) {
    const report = await getWorkspaceSlaAlerts(ws.organizationId, ws.id, slaMinutes);
    const unescalatedCritical = report.items.filter(
      (item) => item.severity === 'CRITICAL' && item.priority !== 'URGENT'
    );

    for (const item of unescalatedCritical) {
      await prisma.conversation.update({
        where: { id: item.conversationId },
        data: { priority: 'URGENT', status: 'WAITING_FOR_TEAM' },
      });

      const name =
        `${item.contact.firstName} ${item.contact.lastName ?? ''}`.trim() || item.contact.email;

      await recordActivityEvent({
        organizationId: ws.organizationId,
        workspaceId: ws.id,
        conversationId: item.conversationId,
        contactId: item.contact.id,
        eventType: 'STATUS_CHANGED',
        title: `Auto-escalated SLA breach (${name})`,
        description: `Hot inbound lead waited ${item.waitingMinutes}m (>${slaMinutes}m SLA target).`,
      });

      await notifyMembers({
        organizationId: ws.organizationId,
        workspaceId: ws.id,
        type: 'WORKFLOW_ALERT',
        title: `Hot Lead SLA Breach (${item.waitingMinutes}m): ${name}`,
        body: item.subject || item.snippet || 'Respond immediately to protect conversion rate.',
        linkUrl: `/app/inbox?conversation=${item.conversationId}`,
        dedupeKey: `sla-auto-${item.conversationId}`,
      }).catch(() => {});

      realtimeBus.emit(
        ws.organizationId,
        'conversation.updated',
        { conversationId: item.conversationId, priority: 'URGENT', slaAutoEscalated: true },
        ws.id
      );

      escalatedCount += 1;
    }
  }

  return { workspacesChecked: workspaces.length, escalatedCount };
}
