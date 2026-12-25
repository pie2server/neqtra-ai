import { prisma } from '@neqtra/database';
import { recordActivityEvent } from '../../lib/activity.js';
import { leadHappened } from '../workflows/events.js';
import { realtimeBus } from '../../lib/realtime.js';

export type DealHealthStatus = 'HEALTHY' | 'STALE' | 'AT_RISK' | 'CLOSED';

export interface DealHealth {
  status: DealHealthStatus;
  daysSinceActivity: number;
  reason: string;
}

const RISK_INTENTS = new Set(['NOT_INTERESTED', 'COMPLAINT', 'UNSUBSCRIBE']);

/** Computes deal health from stage state, recency of activity, and latest AI intent. */
export function computeDealHealth(input: {
  isWon: boolean;
  isLost: boolean;
  updatedAt: Date;
  latestConversation?: {
    lastMessageAt: Date | null;
    intent: string | null;
    lastDirection?: string | null;
  } | null;
}): DealHealth {
  const lastConvMs = input.latestConversation?.lastMessageAt?.getTime() ?? 0;
  const lastTouchMs = Math.max(input.updatedAt.getTime(), lastConvMs);
  const daysSinceActivity = Math.max(0, Math.floor((Date.now() - lastTouchMs) / 86_400_000));

  if (input.isWon) {
    return { status: 'CLOSED', daysSinceActivity, reason: 'Deal closed won' };
  }
  if (input.isLost) {
    return { status: 'CLOSED', daysSinceActivity, reason: 'Deal closed lost' };
  }

  const intent = input.latestConversation?.intent ?? null;
  if (intent && RISK_INTENTS.has(intent)) {
    return {
      status: 'AT_RISK',
      daysSinceActivity,
      reason: `Negative prospect signal detected (${intent.replace(/_/g, ' ').toLowerCase()})`,
    };
  }
  if (daysSinceActivity >= 14) {
    return {
      status: 'AT_RISK',
      daysSinceActivity,
      reason: `No activity for ${daysSinceActivity} days`,
    };
  }
  if (daysSinceActivity >= 7) {
    return {
      status: 'STALE',
      daysSinceActivity,
      reason: `Cooling down — ${daysSinceActivity} days since last touch`,
    };
  }
  if (input.latestConversation?.lastDirection === 'OUTBOUND' && daysSinceActivity >= 4) {
    return {
      status: 'STALE',
      daysSinceActivity,
      reason: `Waiting on prospect reply for ${daysSinceActivity} days`,
    };
  }
  return {
    status: 'HEALTHY',
    daysSinceActivity,
    reason:
      daysSinceActivity === 0
        ? 'Active today'
        : `Active ${daysSinceActivity} day${daysSinceActivity === 1 ? '' : 's'} ago`,
  };
}

/**
 * Automatically advances a lead forward in its pipeline when AI detects high-confidence
 * buying or meeting intent. Never moves backward and never overwrites Won/Lost deals.
 */
export async function autoAdvanceLeadStageForIntent(input: {
  organizationId: string;
  workspaceId: string;
  leadId: string;
  intent: string;
  confidence: number;
}): Promise<{ moved: boolean; fromStage?: string; toStage?: string }> {
  if (input.confidence < 0.78) return { moved: false };

  let pattern: RegExp | null = null;
  if (input.intent === 'MEETING_REQUEST') {
    pattern = /demo|meeting|booked|scheduled|discovery/i;
  } else if (input.intent === 'INTERESTED' || input.intent === 'PRICING_INQUIRY') {
    pattern = /qualified|interested|proposal|negotiation|engaged/i;
  }
  if (!pattern) return { moved: false };

  const lead = await prisma.lead.findFirst({
    where: {
      id: input.leadId,
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      deletedAt: null,
    },
    include: {
      stage: {
        include: {
          pipeline: {
            include: { stages: { orderBy: { position: 'asc' } } },
          },
        },
      },
    },
  });
  if (!lead) return { moved: false };
  if (lead.stage?.isWon || lead.stage?.isLost) return { moved: false };

  let stages = lead.stage?.pipeline?.stages ?? [];
  if (!stages.length) {
    const defaultPipeline = await prisma.pipeline.findFirst({
      where: { organizationId: input.organizationId, workspaceId: input.workspaceId },
      include: { stages: { orderBy: { position: 'asc' } } },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (!defaultPipeline) return { moved: false };
    stages = defaultPipeline.stages;
  }

  const currentPos = lead.stage?.position ?? -1;
  const target = stages.find(
    (s) => s.position > currentPos && !s.isLost && !s.isWon && pattern!.test(s.name)
  );
  if (!target || target.id === lead.stageId) return { moved: false };

  await prisma.lead.update({
    where: { id: lead.id },
    data: { stageId: target.id },
  });

  await recordActivityEvent({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    leadId: lead.id,
    contactId: lead.contactId,
    eventType: 'PIPELINE_STAGE_CHANGED',
    title: `AI advanced deal to "${target.name}"`,
    description: `Detected ${input.intent.replace(/_/g, ' ').toLowerCase()} (${Math.round(input.confidence * 100)}% confidence)`,
    metadata: {
      fromStageId: lead.stageId,
      fromStageName: lead.stage?.name ?? null,
      toStageId: target.id,
      toStageName: target.name,
      intent: input.intent,
      confidence: input.confidence,
      autoAdvanced: true,
    },
  });

  realtimeBus.emit(
    input.organizationId,
    'lead.updated',
    { leadId: lead.id, stageId: target.id, autoAdvanced: true },
    input.workspaceId
  );

  void leadHappened(lead.id, 'lead.stage_changed');

  return { moved: true, fromStage: lead.stage?.name, toStage: target.name };
}
