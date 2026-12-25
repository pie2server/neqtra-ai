import {
  prisma,
  type CallDispositionType,
  type CallLifecycleStatus,
  type Prisma,
} from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { realtimeBus } from '../../lib/realtime.js';
import {
  dispatchDialerWebhookEvent,
  syncCallToUnifiedInbox,
  type DialerWebhookEventType,
} from './integrations-sync.service.js';

export const ALLOWED_CALL_TRANSITIONS: Record<CallLifecycleStatus, CallLifecycleStatus[]> = {
  QUEUED: ['VALIDATING', 'CANCELLED', 'FAILED', 'OPTED_OUT'],
  VALIDATING: ['RESERVED', 'OPTED_OUT', 'FAILED', 'CANCELLED'],
  RESERVED: ['INITIATING', 'CANCELLED', 'FAILED'],
  INITIATING: ['RINGING', 'ANSWERED', 'FAILED', 'CANCELLED', 'REJECTED', 'BUSY', 'NO_ANSWER'],
  RINGING: ['ANSWERED', 'IN_PROGRESS', 'BUSY', 'NO_ANSWER', 'REJECTED', 'CANCELLED', 'FAILED'],
  ANSWERED: ['IN_PROGRESS', 'ON_HOLD', 'TRANSFERRING', 'COMPLETED', 'FAILED'],
  IN_PROGRESS: ['ON_HOLD', 'TRANSFERRING', 'COMPLETED', 'FAILED', 'OPTED_OUT'],
  ON_HOLD: ['IN_PROGRESS', 'TRANSFERRING', 'COMPLETED', 'FAILED'],
  TRANSFERRING: ['IN_PROGRESS', 'COMPLETED', 'FAILED'],
  COMPLETED: [],
  BUSY: [],
  NO_ANSWER: [],
  REJECTED: [],
  CANCELLED: [],
  FAILED: [],
  OPTED_OUT: [],
};

export const TERMINAL_CALL_STATUSES = new Set<CallLifecycleStatus>([
  'COMPLETED',
  'BUSY',
  'NO_ANSWER',
  'REJECTED',
  'CANCELLED',
  'FAILED',
  'OPTED_OUT',
]);

export function canTransitionCallState(
  from: CallLifecycleStatus,
  to: CallLifecycleStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_CALL_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Basic E.164 normalization/validation helper (Stage 4 adds full libphonenumber-js country parsing).
 */
export function normalizeE164(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  if (!/^\+[1-9]\d{6,14}$/.test(withPlus)) {
    throw new AppError(
      400,
      'INVALID_PHONE_NUMBER',
      `Invalid E.164 phone number "${raw}". Expected format like +14155552671 or +919876543210.`
    );
  }
  return withPlus;
}

/**
 * Transitions a persisted CallSession safely with idempotent CallEvent recording.
 * Ignores duplicate provider events cleanly.
 */
export async function transitionCallSession(params: {
  organizationId: string;
  callSessionId: string;
  toStatus: CallLifecycleStatus;
  eventType: string;
  providerEventId?: string;
  failureReason?: string;
  payload?: Prisma.InputJsonValue;
}) {
  const session = await prisma.callSession.findFirst({
    where: { id: params.callSessionId, organizationId: params.organizationId },
  });
  if (!session) throw new NotFoundError('CallSession');

  // Idempotent duplicate provider event check
  if (params.providerEventId) {
    const existing = await prisma.callEvent.findUnique({
      where: {
        callSessionId_providerEventId: {
          callSessionId: session.id,
          providerEventId: params.providerEventId,
        },
      },
    });
    if (existing) return session;
  }

  // Ignore out-of-order transitions after terminal state
  if (TERMINAL_CALL_STATUSES.has(session.status) && session.status !== params.toStatus) {
    return session;
  }

  if (!canTransitionCallState(session.status, params.toStatus)) {
    throw new ConflictError(
      `Invalid call state transition from ${session.status} to ${params.toStatus}`
    );
  }

  const now = new Date();
  const isAnswering = params.toStatus === 'ANSWERED' || params.toStatus === 'IN_PROGRESS';
  const isEnding = TERMINAL_CALL_STATUSES.has(params.toStatus);
  const answeredAt = session.answeredAt ?? (isAnswering ? now : null);
  const endedAt = session.endedAt ?? (isEnding ? now : null);
  const durationSec =
    endedAt && answeredAt
      ? Math.max(0, Math.round((endedAt.getTime() - answeredAt.getTime()) / 1000))
      : session.durationSec;

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.callSession.update({
      where: { id: session.id },
      data: {
        status: params.toStatus,
        answeredAt,
        endedAt,
        durationSec,
        billableSec: durationSec > 0 ? Math.ceil(durationSec / 60) * 60 : 0,
        ...(params.failureReason ? { failureReason: params.failureReason } : {}),
      },
    });

    await tx.callEvent.create({
      data: {
        organizationId: params.organizationId,
        callSessionId: session.id,
        eventType: params.eventType,
        fromStatus: session.status,
        toStatus: params.toStatus,
        providerEventId: params.providerEventId,
        payloadJson: params.payload,
      },
    });

    if (session.dialerLeadId) {
      await tx.dialerLead.updateMany({
        where: { id: session.dialerLeadId, organizationId: params.organizationId },
        data: {
          lastCallStatus: params.toStatus,
          ...(isEnding ? { lastContactedAt: now } : {}),
        },
      });
    }

    return next;
  });

  realtimeBus.emit(params.organizationId, 'dialer.call.updated', {
    callSessionId: updated.id,
    workspaceId: updated.workspaceId,
    status: updated.status,
    durationSec: updated.durationSec,
  });

  // Non-blocking Stage 7 webhook dispatch & Unified Inbox PHONE sync on real lifecycle transitions
  const webhookMap: Partial<Record<CallLifecycleStatus, DialerWebhookEventType>> = {
    INITIATING: 'call.started',
    ANSWERED: 'call.answered',
    COMPLETED: 'call.completed',
    FAILED: 'call.failed',
    OPTED_OUT: 'lead.opted_out',
  };
  const webhookEvent = webhookMap[updated.status];
  if (webhookEvent) {
    void dispatchDialerWebhookEvent({
      organizationId: params.organizationId,
      workspaceId: updated.workspaceId,
      event: webhookEvent,
      entityId: updated.id,
      data: {
        callSessionId: updated.id,
        direction: updated.direction,
        mode: updated.mode,
        fromNumber: updated.fromNumber,
        toNumber: updated.toNumber,
        status: updated.status,
        durationSec: updated.durationSec,
        disposition: updated.disposition,
      },
    }).catch(() => {});
  }
  if (isEnding) {
    void syncCallToUnifiedInbox({
      organizationId: params.organizationId,
      workspaceId: updated.workspaceId,
      callSessionId: updated.id,
    }).catch(() => {});
  }

  return updated;
}

/**
 * Records a call disposition and enforces immediate Do-Not-Call suppression when DO_NOT_CALL is selected.
 */
export async function recordCallDisposition(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  disposition: CallDispositionType;
  notes?: string;
  userId: string;
  aiSuggested?: boolean;
}) {
  const session = await prisma.callSession.findFirst({
    where: {
      id: params.callSessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
    },
  });
  if (!session) throw new NotFoundError('CallSession');

  const saved = await prisma.$transaction(async (tx) => {
    const record = await tx.callDisposition.create({
      data: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        callSessionId: session.id,
        disposition: params.disposition,
        notes: params.notes,
        aiSuggested: params.aiSuggested ?? false,
        validatedById: params.userId,
      },
    });

    const updatedCall = await tx.callSession.update({
      where: { id: session.id },
      data: {
        disposition: params.disposition,
        dispositionNotes: params.notes,
      },
    });

    // Mandatory compliance rule: DO_NOT_CALL immediately updates suppression list & marks consent REVOKED
    if (params.disposition === 'DO_NOT_CALL') {
      const targetPhone =
        session.direction === 'OUTBOUND' ? session.toNumber : session.fromNumber;
      await tx.doNotCallEntry.upsert({
        where: {
          organizationId_phoneE164: {
            organizationId: params.organizationId,
            phoneE164: targetPhone,
          },
        },
        update: {
          reason: params.notes || 'Marked Do Not Call during call disposition',
          source: 'DISPOSITION',
          addedById: params.userId,
        },
        create: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          phoneE164: targetPhone,
          reason: params.notes || 'Marked Do Not Call during call disposition',
          source: 'DISPOSITION',
          addedById: params.userId,
        },
      });

      await tx.contactConsent.upsert({
        where: {
          workspaceId_phoneE164: {
            workspaceId: params.workspaceId,
            phoneE164: targetPhone,
          },
        },
        update: { status: 'REVOKED', recordedById: params.userId, recordedAt: new Date() },
        create: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          phoneE164: targetPhone,
          status: 'REVOKED',
          source: 'DISPOSITION',
          recordedById: params.userId,
        },
      });

      if (session.dialerLeadId) {
        await tx.dialerLead.updateMany({
          where: { id: session.dialerLeadId, organizationId: params.organizationId },
          data: { queueStatus: 'REMOVED', consentStatus: 'REVOKED' },
        });
      }
    }

    return { call: updatedCall, disposition: record };
  });

  if (params.disposition === 'DO_NOT_CALL') {
    const targetPhone =
      session.direction === 'OUTBOUND' ? session.toNumber : session.fromNumber;
    void dispatchDialerWebhookEvent({
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      event: 'lead.opted_out',
      entityId: `${session.id}:dnc`,
      data: {
        callSessionId: session.id,
        phoneE164: targetPhone,
        source: 'DISPOSITION',
        reason: params.notes ?? null,
      },
    }).catch(() => {});
  }

  void syncCallToUnifiedInbox({
    organizationId: params.organizationId,
    workspaceId: params.workspaceId,
    callSessionId: session.id,
    actorUserId: params.userId,
  }).catch(() => {});

  return saved;
}
