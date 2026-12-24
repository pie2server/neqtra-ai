import { prisma } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';
import { asteriskAri } from './asterisk-ari.adapter.js';
import { dograhAdapter } from './dograh.adapter.js';
import { transitionCallSession } from './call-state-machine.js';
import { setOutboundCallsStopped } from '../../lib/voice-guard.js';

export interface RateCardRates {
  billingIncrementSec: number;
  telephonyPerMinMicros: number;
  aiVoicePerMinMicros: number;
  transcriptionPerMinMicros: number;
  providerCostPerMinMicros: number;
}

export interface CallCostBreakdown {
  billableSec: number;
  telephonyMicros: number;
  aiVoiceMicros: number;
  transcriptionMicros: number;
  customerChargeMicros: number;
  providerCostMicros: number;
  marginMicros: number;
}

/**
 * Rounds call duration up to the configured billing increment (e.g., 60s).
 * Returns 0 for zero/negative durations so unanswered calls are never overbilled.
 */
export function computeBillableSeconds(durationSec: number, incrementSec = 60): number {
  const safeDur = Math.max(0, Math.floor(durationSec));
  if (safeDur === 0) return 0;
  const safeInc = Math.max(1, Math.floor(incrementSec));
  return Math.ceil(safeDur / safeInc) * safeInc;
}

/**
 * Integer-micros safe monetary calculation ($1.00 = 1,000,000 micros).
 * Avoids IEEE-754 floating-point drift across millions of billed seconds.
 */
export function calculateCallCostBreakdown(params: {
  durationSec: number;
  isAiVoice: boolean;
  hasTranscript: boolean;
  rates: RateCardRates;
}): CallCostBreakdown {
  const billableSec = computeBillableSeconds(params.durationSec, params.rates.billingIncrementSec);
  if (billableSec === 0) {
    return {
      billableSec: 0,
      telephonyMicros: 0,
      aiVoiceMicros: 0,
      transcriptionMicros: 0,
      customerChargeMicros: 0,
      providerCostMicros: 0,
      marginMicros: 0,
    };
  }

  const perSecMicros = (ratePerMin: number) =>
    Math.ceil((Math.max(0, Math.floor(ratePerMin)) * billableSec) / 60);

  const telephonyMicros = perSecMicros(params.rates.telephonyPerMinMicros);
  const aiVoiceMicros = params.isAiVoice ? perSecMicros(params.rates.aiVoicePerMinMicros) : 0;
  const transcriptionMicros = params.hasTranscript
    ? perSecMicros(params.rates.transcriptionPerMinMicros)
    : 0;

  const customerChargeMicros = telephonyMicros + aiVoiceMicros + transcriptionMicros;
  const providerCostMicros = perSecMicros(params.rates.providerCostPerMinMicros);
  const marginMicros = customerChargeMicros - providerCostMicros;

  return {
    billableSec,
    telephonyMicros,
    aiVoiceMicros,
    transcriptionMicros,
    customerChargeMicros,
    providerCostMicros,
    marginMicros,
  };
}

/**
 * Reconciles a persisted CallSession against an approved TelephonyRateCard (tenant override > global).
 * Never fabricates charges when no approved rate card exists.
 */
export async function reconcileCallBilling(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  countryCode?: string;
}): Promise<
  | { reconciled: true; breakdown: CallCostBreakdown; rateCardId: string }
  | { reconciled: false; reason: 'no_approved_rate_card' }
> {
  const call = await prisma.callSession.findFirst({
    where: {
      id: params.callSessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
    },
    include: {
      transcript: { select: { id: true } },
    },
  });
  if (!call) throw new NotFoundError('CallSession');

  const countryCode = (params.countryCode || inferCountryFromE164(call.toNumber)).toUpperCase();

  // Prefer org-specific rate card, then global default (organizationId: null)
  const rateCard =
    (await prisma.telephonyRateCard.findFirst({
      where: { organizationId: params.organizationId, countryCode, direction: call.direction },
    })) ??
    (await prisma.telephonyRateCard.findFirst({
      where: { organizationId: null, countryCode, direction: call.direction },
    })) ??
    (await prisma.telephonyRateCard.findFirst({
      where: { organizationId: null, countryCode: 'DEFAULT', direction: call.direction },
    }));

  if (!rateCard) {
    return { reconciled: false, reason: 'no_approved_rate_card' };
  }

  const breakdown = calculateCallCostBreakdown({
    durationSec: call.durationSec,
    isAiVoice: call.mode === 'AI_VOICE',
    hasTranscript: Boolean(call.transcript),
    rates: {
      billingIncrementSec: rateCard.billingIncrementSec,
      telephonyPerMinMicros: rateCard.telephonyPerMinMicros,
      aiVoicePerMinMicros: rateCard.aiVoicePerMinMicros,
      transcriptionPerMinMicros: rateCard.transcriptionPerMinMicros,
      providerCostPerMinMicros: rateCard.providerCostPerMinMicros,
    },
  });

  await prisma.$transaction(async (tx) => {
    const events: Array<{ usageType: string; amountMicros: number }> = [
      { usageType: 'TELEPHONY_MINUTE', amountMicros: breakdown.telephonyMicros },
    ];
    if (breakdown.aiVoiceMicros > 0) {
      events.push({ usageType: 'AI_VOICE_MINUTE', amountMicros: breakdown.aiVoiceMicros });
    }
    if (breakdown.transcriptionMicros > 0) {
      events.push({ usageType: 'TRANSCRIPTION_MINUTE', amountMicros: breakdown.transcriptionMicros });
    }

    for (const ev of events) {
      const idempotencyKey = `usage:${call.id}:${ev.usageType}`;
      await tx.telephonyUsageEvent.upsert({
        where: { idempotencyKey },
        update: {
          quantitySec: breakdown.billableSec,
          amountMicros: ev.amountMicros,
        },
        create: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          callSessionId: call.id,
          usageType: ev.usageType,
          quantitySec: breakdown.billableSec,
          amountMicros: ev.amountMicros,
          idempotencyKey,
        },
      });
    }

    await tx.telephonyCostRecord.upsert({
      where: { callSessionId: call.id },
      update: {
        providerCostMicros: breakdown.providerCostMicros,
        customerChargeMicros: breakdown.customerChargeMicros,
        marginMicros: breakdown.marginMicros,
        reconciledAt: new Date(),
      },
      create: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        callSessionId: call.id,
        providerCostMicros: breakdown.providerCostMicros,
        customerChargeMicros: breakdown.customerChargeMicros,
        marginMicros: breakdown.marginMicros,
      },
    });

    await tx.callSession.update({
      where: { id: call.id },
      data: {
        billableSec: breakdown.billableSec,
        finalCostMicros: breakdown.customerChargeMicros,
      },
    });
  });

  return { reconciled: true, breakdown, rateCardId: rateCard.id };
}

function inferCountryFromE164(e164: string): string {
  if (e164.startsWith('+91')) return 'IN';
  if (e164.startsWith('+44')) return 'GB';
  if (e164.startsWith('+1')) return 'US';
  return 'DEFAULT';
}

/**
 * Computes real Smart Dialer analytics strictly from persisted CallSession / CallTranscript rows.
 * Separates Human vs AI voice metrics cleanly; never fabricates numbers.
 */
export async function getSmartDialerAnalytics(params: {
  organizationId: string;
  workspaceId: string;
  days?: number;
}) {
  const days = [7, 30, 90].includes(Number(params.days)) ? Number(params.days) : 30;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [calls, costAgg] = await Promise.all([
    prisma.callSession.findMany({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        createdAt: { gte: since },
      },
      include: {
        transcript: { select: { latencyMs: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.telephonyCostRecord.aggregate({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        reconciledAt: { gte: since },
      },
      _sum: {
        customerChargeMicros: true,
        providerCostMicros: true,
        marginMicros: true,
      },
    }),
  ]);

  const isConnected = (c: (typeof calls)[number]) => Boolean(c.answeredAt) || c.durationSec > 0;
  const totalCalls = calls.length;
  const incomingCalls = calls.filter((c) => c.direction === 'INBOUND').length;
  const outgoingCalls = calls.filter((c) => c.direction === 'OUTBOUND').length;
  const connectedCalls = calls.filter(isConnected).length;
  const failedCalls = calls.filter((c) => c.status === 'FAILED').length;
  const missedCalls = calls.filter((c) =>
    ['NO_ANSWER', 'BUSY', 'REJECTED'].includes(c.status)
  ).length;

  const totalDurationSec = calls.reduce((acc, c) => acc + c.durationSec, 0);
  const totalBillableSec = calls.reduce((acc, c) => acc + c.billableSec, 0);
  const interestedLeads = calls.filter((c) => c.disposition === 'INTERESTED').length;
  const qualifiedLeads = calls.filter((c) => c.disposition === 'QUALIFIED').length;
  const meetingsBooked = calls.filter((c) => c.disposition === 'MEETING_BOOKED').length;

  const answerRatePct = totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 1000) / 10 : 0;
  const avgCallDurationSec = connectedCalls > 0 ? Math.round(totalDurationSec / connectedCalls) : 0;
  const callToMeetingConversionPct =
    connectedCalls > 0 ? Math.round((meetingsBooked / connectedCalls) * 1000) / 10 : 0;

  const totalCustomerChargeMicros =
    costAgg._sum.customerChargeMicros ??
    calls.reduce((acc, c) => acc + c.finalCostMicros, 0);

  const costPerConnectedCallMicros =
    connectedCalls > 0 ? Math.round(totalCustomerChargeMicros / connectedCalls) : 0;
  const costPerBookedMeetingMicros =
    meetingsBooked > 0 ? Math.round(totalCustomerChargeMicros / meetingsBooked) : 0;

  const summarizeBucket = (bucket: typeof calls) => {
    const conn = bucket.filter(isConnected).length;
    const dur = bucket.reduce((a, c) => a + c.durationSec, 0);
    const mtgs = bucket.filter((c) => c.disposition === 'MEETING_BOOKED').length;
    return {
      totalCalls: bucket.length,
      connectedCalls: conn,
      failedCalls: bucket.filter((c) => c.status === 'FAILED').length,
      meetingsBooked: mtgs,
      totalMinutes: Math.round((dur / 60) * 10) / 10,
      answerRatePct: bucket.length > 0 ? Math.round((conn / bucket.length) * 1000) / 10 : 0,
      costMicros: bucket.reduce((a, c) => a + c.finalCostMicros, 0),
    };
  };

  const humanCalls = calls.filter((c) => c.mode !== 'AI_VOICE');
  const aiCalls = calls.filter((c) => c.mode === 'AI_VOICE');

  // Group provider failures
  const providerFailureMap = new Map<string, number>();
  for (const c of calls) {
    if (c.status === 'FAILED') {
      providerFailureMap.set(c.providerName, (providerFailureMap.get(c.providerName) ?? 0) + 1);
    }
  }

  // Group SDR performance (human calls with userId)
  const sdrMap = new Map<
    string,
    { userId: string; totalCalls: number; connectedCalls: number; meetingsBooked: number; durationSec: number }
  >();
  for (const c of humanCalls) {
    if (!c.userId) continue;
    const cur = sdrMap.get(c.userId) ?? {
      userId: c.userId,
      totalCalls: 0,
      connectedCalls: 0,
      meetingsBooked: 0,
      durationSec: 0,
    };
    cur.totalCalls += 1;
    if (isConnected(c)) cur.connectedCalls += 1;
    if (c.disposition === 'MEETING_BOOKED') cur.meetingsBooked += 1;
    cur.durationSec += c.durationSec;
    sdrMap.set(c.userId, cur);
  }

  const sdrIds = [...sdrMap.keys()];
  const sdrUsers = sdrIds.length
    ? await prisma.user.findMany({
        where: { id: { in: sdrIds } },
        select: { id: true, fullName: true, email: true },
      })
    : [];
  const sdrUserLookup = new Map(sdrUsers.map((u) => [u.id, u]));

  // Group AI Voice Agent performance
  const agentMap = new Map<
    string,
    { voiceAgentId: string; totalCalls: number; connectedCalls: number; meetingsBooked: number; durationSec: number }
  >();
  for (const c of aiCalls) {
    if (!c.voiceAgentId) continue;
    const cur = agentMap.get(c.voiceAgentId) ?? {
      voiceAgentId: c.voiceAgentId,
      totalCalls: 0,
      connectedCalls: 0,
      meetingsBooked: 0,
      durationSec: 0,
    };
    cur.totalCalls += 1;
    if (isConnected(c)) cur.connectedCalls += 1;
    if (c.disposition === 'MEETING_BOOKED') cur.meetingsBooked += 1;
    cur.durationSec += c.durationSec;
    agentMap.set(c.voiceAgentId, cur);
  }

  const agentIds = [...agentMap.keys()];
  const voiceAgents = agentIds.length
    ? await prisma.voiceAgent.findMany({
        where: { id: { in: agentIds } },
        select: { id: true, name: true },
      })
    : [];
  const agentLookup = new Map(voiceAgents.map((a) => [a.id, a.name]));

  const latencies = calls
    .map((c) => c.transcript?.latencyMs)
    .filter((v): v is number => typeof v === 'number' && v >= 0);
  const avgTranscriptLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;

  return {
    windowDays: days,
    since: since.toISOString(),
    totals: {
      totalCalls,
      incomingCalls,
      outgoingCalls,
      connectedCalls,
      failedCalls,
      missedCalls,
      answerRatePct,
      avgCallDurationSec,
      totalCallMinutes: Math.round((totalDurationSec / 60) * 10) / 10,
      billableMinutes: Math.round((totalBillableSec / 60) * 10) / 10,
      interestedLeads,
      qualifiedLeads,
      meetingsBooked,
      callToMeetingConversionPct,
      totalCustomerChargeMicros,
      costPerConnectedCallMicros,
      costPerBookedMeetingMicros,
    },
    humanVsAi: {
      human: summarizeBucket(humanCalls),
      ai: summarizeBucket(aiCalls),
    },
    sdrPerformance: [...sdrMap.values()].map((s) => ({
      ...s,
      name: sdrUserLookup.get(s.userId)?.fullName || sdrUserLookup.get(s.userId)?.email || 'SDR',
      totalMinutes: Math.round((s.durationSec / 60) * 10) / 10,
    })),
    aiAgentPerformance: [...agentMap.values()].map((a) => ({
      ...a,
      name: agentLookup.get(a.voiceAgentId) || 'Voice Agent',
      totalMinutes: Math.round((a.durationSec / 60) * 10) / 10,
    })),
    providerFailures: [...providerFailureMap.entries()].map(([providerName, count]) => ({
      providerName,
      failedCalls: count,
    })),
    voiceLatency: {
      avgTranscriptLatencyMs,
      sampleCount: latencies.length,
    },
  };
}

/**
 * Super Admin platform-wide telephony health, revenue/margin aggregates, and policy controls.
 */
export async function getAdminTelephonyOverview() {
  const [ari, dograh, activeCalls, failedCalls24h, queuedSessions, costAgg, policies, trunks, numbers, stop] =
    await Promise.all([
      asteriskAri.verifyConnection(),
      dograhAdapter.verifyConnection(),
      prisma.callSession.count({
        where: { status: { in: ['INITIATING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD'] } },
      }),
      prisma.callSession.count({
        where: {
          status: 'FAILED',
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      }),
      prisma.dialerSession.count({ where: { status: 'ACTIVE' } }),
      prisma.telephonyCostRecord.aggregate({
        _sum: {
          providerCostMicros: true,
          customerChargeMicros: true,
          marginMicros: true,
        },
        _count: { id: true },
      }),
      prisma.callingPolicy.count(),
      prisma.sipTrunk.count({ where: { enabled: true } }),
      prisma.phoneNumber.count({ where: { status: 'ACTIVE' } }),
      prisma.platformSetting.findUnique({ where: { key: 'outbound_calls_stopped' } }),
    ]);

  return {
    health: { asterisk: ari, dograh },
    live: {
      activeCalls,
      failedCalls24h,
      activeDialerSessions: queuedSessions,
      enabledSipTrunks: trunks,
      activePhoneNumbers: numbers,
      totalPolicies: policies,
    },
    allCallsStopped: stop?.value === true,
    financials: {
      reconciledCallCount: costAgg._count.id,
      providerCostMicros: costAgg._sum.providerCostMicros ?? 0,
      customerChargeMicros: costAgg._sum.customerChargeMicros ?? 0,
      marginMicros: costAgg._sum.marginMicros ?? 0,
    },
  };
}

/** Hangs up at the phone provider. Throws when the call may still be going on. */
export async function hangUpCall(call: { mode: string; providerCallId: string | null }): Promise<void> {
  if (!call.providerCallId) return;
  if (call.mode === 'AI_VOICE') {
    throw new AppError(
      422,
      'AI_CALL_CANNOT_BE_ENDED',
      'The voice server cannot end an AI call that is already connected. It stops at its maximum length.'
    );
  }
  try {
    await asteriskAri.hangupCall(call.providerCallId, 'normal');
  } catch (err) {
    // Not found: the other side already hung up
    if (!(err instanceof AppError && err.statusCode === 404)) throw err;
  }
}

export type EmergencyAction =
  | 'DISABLE_ALL_OUTBOUND'
  | 'ENABLE_ALL_OUTBOUND'
  | 'DISABLE_ALL_AI_VOICE'
  | 'PAUSE_TENANT'
  | 'RESUME_TENANT'
  | 'DISABLE_SIP_TRUNK'
  | 'DISABLE_NUMBER'
  | 'STOP_QUEUED_DIALING'
  | 'TERMINATE_ACTIVE_CALL';

/**
 * Executes a backend-enforced Super Admin telephony emergency kill switch and logs an AuditLog.
 */
export async function executeEmergencyControl(params: {
  action: EmergencyAction;
  actorUserId: string;
  reason: string;
  targetId?: string;
}) {
  let affected = 0;

  switch (params.action) {
    case 'DISABLE_ALL_OUTBOUND': {
      // Customers' own settings stay as they are, so ending the stop does not resume a paused customer
      await setOutboundCallsStopped(true, params.actorUserId);
      affected = await prisma.callingPolicy.count();
      break;
    }
    case 'ENABLE_ALL_OUTBOUND': {
      await setOutboundCallsStopped(false, params.actorUserId);
      affected = await prisma.callingPolicy.count({ where: { outboundCallingDisabled: false } });
      break;
    }
    case 'DISABLE_ALL_AI_VOICE': {
      const r = await prisma.callingPolicy.updateMany({
        data: { aiVoiceCallingEnabled: false },
      });
      affected = r.count;
      break;
    }
    case 'PAUSE_TENANT': {
      if (!params.targetId) throw new NotFoundError('targetId (organizationId or workspaceId)');
      const r = await prisma.callingPolicy.updateMany({
        where: { OR: [{ organizationId: params.targetId }, { workspaceId: params.targetId }] },
        data: { outboundCallingDisabled: true, aiVoiceCallingEnabled: false },
      });
      affected = r.count;
      break;
    }
    case 'RESUME_TENANT': {
      if (!params.targetId) throw new NotFoundError('targetId (organizationId or workspaceId)');
      const r = await prisma.callingPolicy.updateMany({
        where: { OR: [{ organizationId: params.targetId }, { workspaceId: params.targetId }] },
        data: { outboundCallingDisabled: false },
      });
      affected = r.count;
      break;
    }
    case 'DISABLE_SIP_TRUNK': {
      if (!params.targetId) throw new NotFoundError('targetId (sipTrunkId)');
      await prisma.sipTrunk.update({
        where: { id: params.targetId },
        data: { enabled: false },
      });
      affected = 1;
      break;
    }
    case 'DISABLE_NUMBER': {
      if (!params.targetId) throw new NotFoundError('targetId (phoneNumberId)');
      await prisma.phoneNumber.update({
        where: { id: params.targetId },
        data: { status: 'DISABLED', outboundEnabled: false },
      });
      affected = 1;
      break;
    }
    case 'STOP_QUEUED_DIALING': {
      const r = await prisma.dialerSession.updateMany({
        where: { status: { in: ['ACTIVE', 'PAUSED'] } },
        data: { status: 'STOPPED', endedAt: new Date() },
      });
      affected = r.count;
      break;
    }
    case 'TERMINATE_ACTIVE_CALL': {
      if (!params.targetId) throw new NotFoundError('targetId (callSessionId)');
      const call = await prisma.callSession.findUnique({ where: { id: params.targetId } });
      if (!call) throw new NotFoundError('CallSession');
      await hangUpCall(call);
      await transitionCallSession({
        organizationId: call.organizationId,
        callSessionId: call.id,
        toStatus: 'CANCELLED',
        eventType: 'ADMIN_EMERGENCY_TERMINATE',
        providerEventId: `admin_term:${call.id}`,
        failureReason: params.reason,
      });
      affected = 1;
      break;
    }
  }

  await prisma.auditLog.create({
    data: {
      userId: params.actorUserId,
      action: `TELEPHONY_EMERGENCY_${params.action}`,
      resource: 'TelephonyEmergency',
      resourceId: params.targetId ?? null,
      details: { reason: params.reason, affected },
    },
  });

  return { action: params.action, affected, reason: params.reason };
}
