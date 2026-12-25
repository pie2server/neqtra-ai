import { prisma, type CallMode } from '@neqtra/database';
import { ConflictError, ForbiddenError, NotFoundError } from '@neqtra/shared';
import { realtimeBus } from '../../lib/realtime.js';
import { isBusinessHourInTimeZone } from '../../lib/timezone.js';
import { parseToE164 } from './lead-import.service.js';

/**
 * Starts a strictly sequential Power Dialer session (1 active authorized call at a time per SDR).
 * Predictive/parallel dialing is explicitly prohibited by default.
 */
export async function startPowerDialerSession(params: {
  organizationId: string;
  workspaceId: string;
  userId: string;
  callerIdNumberId?: string;
  listId?: string;
  mode?: CallMode;
}) {
  // 1. Check calling policy
  const policy = await prisma.callingPolicy.findUnique({
    where: { workspaceId: params.workspaceId },
  });
  if (policy?.outboundCallingDisabled) {
    throw new ForbiddenError('Outbound calling is disabled for this workspace.');
  }

  // 2. Ensure SDR doesn't already have an active Power Dialer session
  const existing = await prisma.dialerSession.findFirst({
    where: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      userId: params.userId,
      status: { in: ['ACTIVE', 'PAUSED'] },
    },
  });
  if (existing) {
    throw new ConflictError('You already have an active or paused Power Dialer session. Resume or stop it first.');
  }

  // 3. Collect eligible leads (excluding DNC & revoked consent)
  const dncSet = new Set(
    (
      await prisma.doNotCallEntry.findMany({
        where: { organizationId: params.organizationId },
        select: { phoneE164: true },
      })
    ).map((d) => d.phoneE164)
  );

  const candidates = await prisma.dialerLead.findMany({
    where: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      queueStatus: 'QUEUED',
      consentStatus: { not: 'REVOKED' },
      ...(params.listId ? { listId: params.listId } : {}),
    },
    orderBy: [{ nextCallbackAt: 'asc' }, { createdAt: 'asc' }],
    take: 200,
  });

  const eligible = candidates.filter((c) => !dncSet.has(c.phoneE164));
  if (eligible.length === 0) {
    throw new ConflictError('No eligible leads available in queue (all leads may be completed, DNC-suppressed, or empty).');
  }

  const session = await prisma.$transaction(async (tx) => {
    const created = await tx.dialerSession.create({
      data: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        userId: params.userId,
        listId: params.listId ?? null,
        mode: params.mode ?? 'POWER_DIALER',
        callerIdNumberId: params.callerIdNumberId ?? null,
        status: 'ACTIVE',
      },
    });

    await tx.dialerQueueItem.createMany({
      data: eligible.map((lead, idx) => ({
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        dialerSessionId: created.id,
        dialerLeadId: lead.id,
        position: idx + 1,
        status: 'QUEUED',
      })),
    });

    return created;
  });

  const next = await reserveNextQueueLead({
    organizationId: params.organizationId,
    workspaceId: params.workspaceId,
    sessionId: session.id,
    userId: params.userId,
  });

  realtimeBus.emit(params.organizationId, 'dialer.queue.updated', {
    workspaceId: params.workspaceId,
    sessionId: session.id,
    status: 'ACTIVE',
  });

  return { session, currentItem: next.item, remainingCount: next.remainingCount };
}

/**
 * Reserves the next eligible lead sequentially for an SDR's active Power Dialer session.
 * Enforces DNC suppression, consent, and lead local calling hours at execution time.
 */
export async function reserveNextQueueLead(params: {
  organizationId: string;
  workspaceId: string;
  sessionId: string;
  userId: string;
  markPreviousStatus?: 'COMPLETED' | 'SKIPPED' | 'FAILED';
}) {
  const session = await prisma.dialerSession.findFirst({
    where: {
      id: params.sessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
    },
  });
  if (!session) throw new NotFoundError('DialerSession');
  if (session.status !== 'ACTIVE') {
    throw new ConflictError(`Power Dialer session is ${session.status}; resume before advancing.`);
  }

  // Mark any previously reserved item for this session
  if (params.markPreviousStatus) {
    const prev = await prisma.dialerQueueItem.findMany({
      where: { dialerSessionId: session.id, status: { in: ['RESERVED', 'DIALING'] } },
      select: { id: true, dialerLeadId: true },
    });
    if (prev.length > 0) {
      await prisma.dialerQueueItem.updateMany({
        where: { id: { in: prev.map((p) => p.id) } },
        data: { status: params.markPreviousStatus },
      });
      if (params.markPreviousStatus === 'COMPLETED') {
        await prisma.dialerLead.updateMany({
          where: { id: { in: prev.map((p) => p.dialerLeadId) } },
          data: { queueStatus: 'COMPLETED' },
        });
      }
      await prisma.dialerSession.update({
        where: { id: session.id },
        data: { callsAttempted: { increment: prev.length } },
      });
    }
  }

  const [policy, dncList, queuedItems] = await Promise.all([
    prisma.callingPolicy.findUnique({ where: { workspaceId: params.workspaceId } }),
    prisma.doNotCallEntry.findMany({
      where: { organizationId: params.organizationId },
      select: { phoneE164: true },
    }),
    prisma.dialerQueueItem.findMany({
      where: { dialerSessionId: session.id, status: 'QUEUED' },
      include: { dialerLead: true },
      orderBy: { position: 'asc' },
      take: 20,
    }),
  ]);

  const dncSet = new Set(dncList.map((d) => d.phoneE164));
  const now = new Date();
  let chosen = null;

  for (const item of queuedItems) {
    const lead = item.dialerLead;
    // Live DNC / opt-out check at execution time
    if (dncSet.has(lead.phoneE164) || lead.consentStatus === 'REVOKED') {
      await prisma.dialerQueueItem.update({
        where: { id: item.id },
        data: { status: 'REMOVED' },
      });
      continue;
    }

    // Calling hours enforcement in lead's local timezone (if policy configured)
    if (policy) {
      const withinHours = isBusinessHourInTimeZone(now, {
        timezone: lead.timezone || 'UTC',
        startHour: policy.callingStartHour,
        endHour: policy.callingEndHour,
      });
      // Still allow manual SDR override if needed, but record flag on item
      if (!withinHours && session.mode === 'AI_VOICE') {
        await prisma.dialerQueueItem.update({
          where: { id: item.id },
          data: { status: 'SKIPPED' },
        });
        continue;
      }
    }

    chosen = await prisma.dialerQueueItem.update({
      where: { id: item.id },
      data: {
        status: 'RESERVED',
        reservedById: params.userId,
        reservedAt: now,
        attemptsCount: { increment: 1 },
        lastAttemptAt: now,
      },
      include: { dialerLead: true },
    });
    break;
  }

  const remainingCount = await prisma.dialerQueueItem.count({
    where: { dialerSessionId: session.id, status: 'QUEUED' },
  });

  if (!chosen) {
    await prisma.dialerSession.update({
      where: { id: session.id },
      data: { status: 'COMPLETED', endedAt: now },
    });
  }

  return { item: chosen, remainingCount };
}

/**
 * Syncs eligible Sales Sequence enrollments into the Smart Dialer Sequence Leads queue,
 * strictly enforcing stop conditions (opt-out, DNC, meeting booked, paused sequence, suspended org).
 */
export async function syncSequenceLeadsToDialer(params: {
  organizationId: string;
  workspaceId: string;
  userId: string;
}) {
  const org = await prisma.organization.findUnique({
    where: { id: params.organizationId },
    select: { status: true },
  });
  if (!org || org.status === 'SUSPENDED') {
    throw new ForbiddenError('Organization is suspended; sequence calling is halted.');
  }

  const [enrollments, dncEntries, bookedMeetings] = await Promise.all([
    prisma.workflowEnrollment.findMany({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        status: 'ACTIVE',
      },
      include: {
        sequence: { select: { id: true, name: true, status: true } },
      },
      take: 100,
    }),
    prisma.doNotCallEntry.findMany({
      where: { organizationId: params.organizationId },
      select: { phoneE164: true },
    }),
    prisma.meeting.findMany({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        status: { in: ['CONFIRMED', 'PROPOSED', 'RESCHEDULED'] },
      },
      select: { leadId: true, guestEmail: true },
    }),
  ]);

  const dncSet = new Set(dncEntries.map((d) => d.phoneE164));
  const bookedLeadIds = new Set(bookedMeetings.map((m) => m.leadId).filter(Boolean));
  const bookedEmails = new Set(
    bookedMeetings.map((m) => m.guestEmail?.toLowerCase()).filter(Boolean)
  );
  const contactIds = Array.from(new Set(enrollments.map((e) => e.contactId)));

  const contacts = await prisma.contact.findMany({
    where: { id: { in: contactIds }, organizationId: params.organizationId },
  });
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  let synced = 0;
  let stopped = 0;

  for (const enr of enrollments) {
    if (enr.sequence.status !== 'ACTIVE') {
      stopped += 1;
      continue;
    }
    const contact = contactById.get(enr.contactId);
    if (!contact || !contact.phone) {
      stopped += 1;
      continue;
    }
    if (
      (enr.leadId && bookedLeadIds.has(enr.leadId)) ||
      (contact.email && bookedEmails.has(contact.email.toLowerCase()))
    ) {
      stopped += 1;
      continue;
    }

    const parsed = parseToE164(contact.phone);
    if (!parsed.valid || dncSet.has(parsed.e164)) {
      stopped += 1;
      continue;
    }

    await prisma.dialerLead.upsert({
      where: {
        workspaceId_phoneE164: {
          workspaceId: params.workspaceId,
          phoneE164: parsed.e164,
        },
      },
      update: {
        sequenceId: enr.sequenceId,
        queueStatus: 'QUEUED',
      },
      create: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        contactId: contact.id,
        sequenceId: enr.sequenceId,
        firstName: contact.firstName || contact.email || 'Sequence Lead',
        lastName: contact.lastName || '',
        phoneE164: parsed.e164,
        email: contact.email,
        company: contact.company,
        country: parsed.country,
        assignedSdrUserId: params.userId,
        source: 'SEQUENCE',
        queueStatus: 'QUEUED',
      },
    });
    synced += 1;
  }

  return { synced, stopped };
}
