import { Router } from 'express';
import { prisma, type Prisma } from '@neqtra/database';
import type { DashboardMetricsDTO } from '@neqtra/types';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { folderWhere } from '../inbox/folders.js';
import { MIN_CALL_SECONDS } from '../receptionist/receptionist.service.js';

export const analyticsRouter = Router();

analyticsRouter.use(requireAuth, requireTenantContext);

/** Formats instants as calendar days (YYYY-MM-DD) where the user lives. */
function dayFormatter(timeZone: unknown): (date: Date) => string {
  const create = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  let format = create('UTC');
  if (typeof timeZone === 'string' && timeZone) {
    try {
      format = create(timeZone);
    } catch {
      // Unknown time zone: keep UTC
    }
  }
  return (date) => format.format(date);
}

const DELIVERED: Prisma.MessageWhereInput = { deliveryStatus: { in: ['SENT', 'DELIVERED'] } };

/** Leads that got as far as a meeting, by stage or by an actual booking. */
const REACHED_MEETING: Prisma.LeadWhereInput[] = [
  { status: { in: ['Meeting Booked', 'Proposal Sent', 'Proposal', 'Negotiation', 'Won'] } },
  { stage: { isWon: true } },
  { meetings: { some: { status: { notIn: ['CANCELLED', 'NO_SHOW'] } } } },
];

/**
 * GET /api/v1/analytics/dashboard?days=14&tz=Asia/Kolkata
 * Totals are all-time; `days` and `tz` shape the daily chart and "today".
 * Every number is scoped to the tenant and matches the page it links to.
 */
analyticsRouter.get(
  '/dashboard',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const agentId =
        typeof req.query.agentId === 'string' ? req.query.agentId.trim() || undefined : undefined;
      const daysParam = Math.floor(Number(req.query.days ?? 14));
      const days = daysParam >= 1 && daysParam <= 90 ? daysParam : 14;

      const dayOf = dayFormatter(req.query.tz);
      const today = dayOf(new Date());
      const dayKeys = Array.from({ length: days }, (_, i) => {
        const day = new Date(`${today}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() - (days - 1 - i));
        return day.toISOString().slice(0, 10);
      });
      // One spare day covers every time zone; rows outside the range are dropped when bucketing
      const rangeStart = new Date(`${dayKeys[0]}T00:00:00Z`);
      rangeStart.setUTCDate(rangeStart.getUTCDate() - 1);

      const scope = { organizationId, ...(workspaceId ? { workspaceId } : {}) };
      const leads = { ...scope, deletedAt: null, mergedIntoId: null };
      const conversations: Prisma.ConversationWhereInput = { AND: [scope, folderWhere('all')] };
      const aiReplies: Prisma.MessageWhereInput = {
        organizationId,
        ...(workspaceId ? { conversation: { workspaceId } } : {}),
        senderType: 'AI_AGENT',
        direction: 'OUTBOUND',
        ...DELIVERED,
      };
      const meetings: Prisma.MeetingWhereInput = {
        ...scope,
        status: { notIn: ['CANCELLED', 'NO_SHOW'] },
      };

      const calls: Prisma.CallSessionWhereInput = {
        ...scope,
        direction: 'INBOUND',
        mode: 'AI_VOICE',
        durationSec: { gte: MIN_CALL_SECONDS },
      };

      const [
        callsAnswered,
        urgentCalls,
        callbacksRequested,
        recentCalls,
        totalLeads,
        totalConversations,
        unreadConversations,
        aiRepliesSent,
        repliesDrafted,
        repliesAwaitingApproval,
        failedAiReplies,
        inboundMessages,
        agentsList,
        qualifiedLeads,
        convertedLeads,
        meetingsBooked,
        activeAgents,
        recentConversations,
        channelRows,
        leadsInRange,
        aiRepliesInRange,
        meetingsInRange,
      ] = await Promise.all([
        prisma.callSession.count({ where: calls }),
        prisma.callSession.count({ where: { ...calls, summary: { detectedIntent: 'URGENT' } } }),
        prisma.callSession.count({ where: { ...calls, summary: { callbackRequested: true } } }),
        // Two days hold "today" in every time zone
        prisma.callSession.findMany({
          where: { ...calls, startedAt: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) } },
          select: { startedAt: true },
        }),
        prisma.lead.count({ where: leads }),
        prisma.conversation.count({ where: conversations }),
        prisma.conversation.count({
          where: { AND: [scope, folderWhere('inbox'), { unreadCount: { gt: 0 } }] },
        }),
        prisma.message.count({ where: aiReplies }),
        prisma.aIReplyDraft.count({ where: scope }),
        prisma.approvalRequest.count({
          where: { ...scope, ...(agentId ? { agentId } : {}), status: 'PENDING' },
        }),
        prisma.message.count({ where: { ...aiReplies, deliveryStatus: 'FAILED' } }),
        prisma.message.count({
          where: {
            organizationId,
            ...(workspaceId ? { conversation: { workspaceId } } : {}),
            direction: 'INBOUND',
            senderType: 'CONTACT',
          },
        }),
        prisma.aIAgent.findMany({
          where: { ...scope, deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            name: true,
            status: true,
            type: true,
            executionMode: true,
            _count: { select: { executions: true, approvals: true } },
          },
        }),
        prisma.lead.count({
          where: { ...leads, OR: [{ status: 'Qualified' }, ...REACHED_MEETING] },
        }),
        prisma.lead.count({ where: { ...leads, OR: REACHED_MEETING } }),
        prisma.meeting.count({ where: meetings }),
        prisma.aIAgent.count({ where: { ...scope, status: 'ACTIVE', deletedAt: null } }),
        prisma.conversation.findMany({
          where: conversations,
          orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
          take: 6,
          include: {
            contact: { select: { firstName: true, lastName: true, email: true, company: true } },
          },
        }),
        prisma.conversation.groupBy({
          by: ['channel', 'intent'],
          where: conversations,
          _count: { id: true },
        }),
        prisma.lead.findMany({
          where: { ...leads, createdAt: { gte: rangeStart } },
          select: { createdAt: true },
        }),
        prisma.message.findMany({
          where: { ...aiReplies, sentAt: { gte: rangeStart } },
          select: { sentAt: true },
        }),
        prisma.meeting.findMany({
          where: { ...meetings, createdAt: { gte: rangeStart } },
          select: { createdAt: true },
        }),
      ]);

      const channels = new Map<string, { total: number; positive: number }>();
      const intents = new Map<string | null, number>();
      for (const row of channelRows) {
        intents.set(row.intent, (intents.get(row.intent) ?? 0) + row._count.id);
        const entry = channels.get(row.channel) ?? { total: 0, positive: 0 };
        entry.total += row._count.id;
        if (row.intent === 'INTERESTED' || row.intent === 'MEETING_REQUEST') {
          entry.positive += row._count.id;
        }
        channels.set(row.channel, entry);
      }

      const withIntent = (...names: string[]) =>
        names.reduce((sum, name) => sum + (intents.get(name) ?? 0), 0);
      const positive = {
        meetingRequest: withIntent('MEETING_REQUEST'),
        interested: withIntent('INTERESTED'),
        infoRequest: withIntent('REQUESTING_PRICING', 'REQUESTING_INFO', 'TECHNICAL_QUESTION'),
        referral: withIntent('PARTNERSHIP_INQUIRY', 'EXISTING_CUSTOMER'),
      };
      const negative = {
        notInterested: withIntent('NOT_INTERESTED'),
        unsubscribe: withIntent('UNSUBSCRIBE'),
        doNotContact: withIntent('COMPLAINT'),
      };
      const followUp = withIntent('FOLLOW_UP_LATER', 'OUT_OF_OFFICE');
      const sum = (group: Record<string, number>) =>
        Object.values(group).reduce((total, n) => total + n, 0);
      const classified = sum(positive) + sum(negative) + followUp;
      const inChannels = channelRows.reduce((total, row) => total + row._count.id, 0);

      const daily = new Map(dayKeys.map((day) => [day, { leads: 0, aiReplies: 0, meetings: 0 }]));
      const tally = (dates: Date[], key: 'leads' | 'aiReplies' | 'meetings') => {
        for (const date of dates) {
          const bucket = daily.get(dayOf(date));
          if (bucket) bucket[key] += 1;
        }
      };
      tally(leadsInRange.map((l) => l.createdAt), 'leads');
      tally(aiRepliesInRange.map((m) => m.sentAt), 'aiReplies');
      tally(meetingsInRange.map((m) => m.createdAt), 'meetings');

      const data: DashboardMetricsDTO = {
        callsAnswered,
        callsToday: recentCalls.filter((c) => c.startedAt && dayOf(c.startedAt) === today).length,
        urgentCalls,
        callbacksRequested,
        totalLeads,
        newLeadsToday: daily.get(today)?.leads ?? 0,
        totalConversations,
        unreadConversations,
        aiRepliesSent,
        repliesDrafted,
        repliesAwaitingApproval,
        qualifiedLeads,
        meetingsBooked,
        conversionRate:
          totalLeads > 0 ? Number(((convertedLeads / totalLeads) * 100).toFixed(1)) : 0,
        activeAgents,
        positiveRate: inChannels ? Number(((sum(positive) / inChannels) * 100).toFixed(1)) : 0,
        intentBreakdown: {
          positive,
          negative,
          other: { followUp, uncategorized: inChannels - classified },
        },
        receivedBreakdown: {
          humanReplies: inboundMessages,
          automatedReplies: withIntent('OUT_OF_OFFICE'),
        },
        sentBreakdown: {
          sent: aiRepliesSent,
          pending: repliesAwaitingApproval,
          failed: failedAiReplies,
        },
        agentsSummary: agentsList.map(({ _count, ...agent }) => ({
          ...agent,
          executionsCount: _count.executions,
          approvalsCount: _count.approvals,
        })),
        channelBreakdown: Array.from(channels, ([channel, stats]) => ({
          channel,
          conversations: stats.total,
          positiveRate: Math.round((stats.positive / stats.total) * 100),
        })),
        dailyActivity: Array.from(daily, ([date, stats]) => ({ date, ...stats })),
        recentConversations: recentConversations.map((c) => ({
          id: c.id,
          workspaceId: c.workspaceId,
          contactName: `${c.contact.firstName} ${c.contact.lastName ?? ''}`.trim(),
          contactEmail: c.contact.email,
          company: c.contact.company,
          channel: c.channel,
          status: c.status,
          intent: c.intent,
          lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
          unreadCount: c.unreadCount,
        })),
      };
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// STAGE 6 MULTI-DIMENSIONAL ANALYTICS & REVENUE INTELLIGENCE
// ============================================================================

analyticsRouter.get(
  '/sales',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const pipelines = await prisma.pipeline.findMany({
        where: { organizationId, ...(workspaceId ? { workspaceId } : {}) },
        include: {
          stages: {
            orderBy: { position: 'asc' },
            include: {
              leads: {
                where: { deletedAt: null, mergedIntoId: null },
                select: { id: true, dealValueCents: true, score: true },
              },
            },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

      const primary = pipelines[0];
      const funnel = (primary?.stages ?? []).map((stage) => {
        const count = stage.leads.length;
        const totalValueCents = stage.leads.reduce((s, l) => s + l.dealValueCents, 0);
        const weightedForecastCents = Math.round((totalValueCents * stage.probability) / 100);
        return {
          stageId: stage.id,
          stageName: stage.name,
          probability: stage.probability,
          leadCount: count,
          totalValueCents,
          weightedForecastCents,
          isWon: stage.isWon,
          isLost: stage.isLost,
        };
      });

      const actualWonRevenueCents = funnel
        .filter((f) => f.isWon)
        .reduce((s, f) => s + f.totalValueCents, 0);
      const estimatedWeightedPipelineCents = funnel
        .filter((f) => !f.isWon && !f.isLost)
        .reduce((s, f) => s + f.weightedForecastCents, 0);

      res.json({
        success: true,
        data: {
          pipelineName: primary?.name ?? 'Default Sales Pipeline',
          funnel,
          actualWonRevenueCents,
          estimatedWeightedPipelineCents,
          forecastDisclaimer: 'Weighted pipeline forecast is an estimate based on stage win probabilities, not guaranteed revenue.',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  '/leads',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const leads = await prisma.lead.findMany({
        where: {
          organizationId,
          ...(workspaceId ? { workspaceId } : {}),
          deletedAt: null,
          mergedIntoId: null,
        },
        select: { source: true, score: true, status: true },
      });

      const sourceMap = new Map<string, number>();
      const bands = { cold: 0, low: 0, warm: 0, hot: 0, veryHot: 0 };

      for (const l of leads) {
        const src = l.source?.trim() || 'unattributed';
        sourceMap.set(src, (sourceMap.get(src) ?? 0) + 1);
        if (l.score >= 90) bands.veryHot++;
        else if (l.score >= 75) bands.hot++;
        else if (l.score >= 50) bands.warm++;
        else if (l.score >= 25) bands.low++;
        else bands.cold++;
      }

      res.json({
        success: true,
        data: {
          totalLeads: leads.length,
          bySource: Array.from(sourceMap.entries()).map(([source, count]) => ({ source, count })),
          scoreDistribution: bands,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  '/revenue',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;

      // Strictly separate CRM closed-won deals from subscription MRR/ARR and collected cash
      const [wonLeads, sub, invoices, paidTx] = await Promise.all([
        prisma.lead.aggregate({
          where: {
            organizationId,
            ...(workspaceId ? { workspaceId } : {}),
            deletedAt: null,
            stage: { isWon: true },
          },
          _sum: { dealValueCents: true },
          _count: { id: true },
        }),
        prisma.subscription.findUnique({
          where: { organizationId },
          include: { plan: true },
        }),
        prisma.invoice.findMany({ where: { organizationId } }),
        prisma.paymentTransaction.aggregate({
          where: { organizationId, status: 'PAID' },
          _sum: { amountCents: true },
        }),
      ]);

      const mrrCents = sub?.status === 'ACTIVE' ? sub.plan.monthlyPriceCents : 0;
      const arrCents = mrrCents * 12;
      const outstandingInvoicesCents = invoices
        .filter((i) => i.status !== 'PAID')
        .reduce((s, i) => s + i.amountCents, 0);

      res.json({
        success: true,
        data: {
          crmClosedWonValueCents: wonLeads._sum.dealValueCents ?? 0,
          crmDealsWonCount: wonLeads._count.id,
          subscriptionMrrCents: mrrCents,
          subscriptionArrCents: arrCents,
          cashCollectedCents: paidTx._sum.amountCents ?? 0,
          outstandingInvoicesCents,
          definitions: {
            crmClosedWon: 'Sum of deal values on leads in Won pipeline stages (separate from collected cash).',
            mrr: 'Normalized monthly recurring value of active subscription plans.',
            cashCollected: 'Verified paid transactions recorded by payment gateways.',
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  '/ai',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId } = req.tenant!;
      const [byProvider, approvals] = await Promise.all([
        prisma.aIUsageRecord.groupBy({
          by: ['providerType', 'modelKey'],
          where: { organizationId },
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
          _avg: { latencyMs: true },
        }),
        prisma.approvalRequest.groupBy({
          by: ['status'],
          where: { organizationId },
          _count: { id: true },
        }),
      ]);

      const approved = approvals
        .filter((a) => a.status === 'APPROVED' || a.status === 'EDITED_AND_APPROVED')
        .reduce((s, a) => s + a._count.id, 0);
      const rejected = approvals.find((a) => a.status === 'REJECTED')?._count.id ?? 0;
      const reviewed = approved + rejected;

      res.json({
        success: true,
        data: {
          byProvider,
          approvalRatePercent: reviewed > 0 ? Math.round((approved / reviewed) * 100) : 0,
          approvalsBreakdown: approvals,
          costBasis: 'estimated',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  '/automation',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const where = { organizationId, ...(workspaceId ? { workspaceId } : {}) };
      const [byStatus, avgDur, pendingApprovals] = await Promise.all([
        prisma.workflowExecution.groupBy({
          by: ['status'],
          where,
          _count: { id: true },
        }),
        prisma.workflowExecution.aggregate({ where, _avg: { durationMs: true } }),
        prisma.workflowApproval.count({ where: { ...where, status: 'PENDING' } }),
      ]);

      const total = byStatus.reduce((s, r) => s + r._count.id, 0);
      const completed = byStatus.find((r) => r.status === 'COMPLETED')?._count.id ?? 0;

      res.json({
        success: true,
        data: {
          totalExecutions: total,
          successRatePercent: total > 0 ? Math.round((completed / total) * 100) : 0,
          averageDurationMs: Math.round(avgDur._avg.durationMs ?? 0),
          pendingApprovals,
          byStatus,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  '/team',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId } = req.tenant!;
      const members = await prisma.organizationMember.findMany({
        where: { organizationId },
        include: { user: { select: { id: true, fullName: true, email: true } } },
      });

      const [assigned, won, threads] = await Promise.all([
        prisma.lead.groupBy({
          by: ['ownerId'],
          where: { organizationId, deletedAt: null, ownerId: { not: null } },
          _count: { id: true },
        }),
        prisma.lead.groupBy({
          by: ['ownerId'],
          where: { organizationId, deletedAt: null, ownerId: { not: null }, stage: { isWon: true } },
          _count: { id: true },
          _sum: { dealValueCents: true },
        }),
        prisma.conversation.groupBy({
          by: ['assignedToId'],
          where: {
            organizationId,
            assignedToId: { not: null },
            status: { notIn: ['ARCHIVED', 'CLOSED', 'RESOLVED'] },
          },
          _count: { id: true },
        }),
      ]);
      const reps = members.map((m) => {
        const deals = won.find((r) => r.ownerId === m.userId);
        return {
          userId: m.userId,
          fullName: m.user.fullName,
          role: m.role,
          leadsAssigned: assigned.find((r) => r.ownerId === m.userId)?._count.id ?? 0,
          dealsWon: deals?._count.id ?? 0,
          wonValueCents: deals?._sum.dealValueCents ?? 0,
          openThreads: threads.find((r) => r.assignedToId === m.userId)?._count.id ?? 0,
        };
      });

      res.json({ success: true, data: reps });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/analytics/roi-attribution
 * End-to-end AI Revenue Attribution & ROI:
 * cost per booked meeting, AI-influenced pipeline & won revenue, channel ROI, and agent leaderboard.
 */
analyticsRouter.get(
  '/roi-attribution',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const scope = { organizationId, ...(workspaceId ? { workspaceId } : {}) };

      const [
        aiSpendAgg,
        telephonySpendAgg,
        meetingsBooked,
        touchedConversations,
        runsByAgent,
        leads,
        agents,
        channelCounts,
        callCount,
      ] = await Promise.all([
        prisma.aIUsageRecord.aggregate({
          where: scope,
          _sum: { estimatedCostUsd: true },
          _count: { id: true },
        }),
        prisma.telephonyCostRecord.aggregate({
          where: scope,
          _sum: { customerChargeMicros: true },
        }),
        prisma.meeting.count({
          where: { ...scope, status: { notIn: ['CANCELLED', 'NO_SHOW'] } },
        }),
        prisma.agentExecution.findMany({
          where: { ...scope, conversationId: { not: null } },
          select: { conversationId: true },
          distinct: ['conversationId'],
        }),
        prisma.agentExecution.groupBy({
          by: ['agentId'],
          where: scope,
          _count: { id: true },
          _sum: { costUsdMicros: true },
          _avg: { latencyMs: true },
        }),
        prisma.lead.findMany({
          where: { ...scope, deletedAt: null, mergedIntoId: null },
          select: {
            id: true,
            dealValueCents: true,
            contactId: true,
            stage: { select: { isWon: true } },
            contact: {
              select: {
                conversations: {
                  select: { id: true, channel: true },
                },
              },
            },
          },
        }),
        prisma.aIAgent.findMany({
          where: { ...scope, deletedAt: null },
          select: { id: true, name: true, type: true, executionMode: true, status: true },
        }),
        prisma.conversation.groupBy({
          by: ['channel'],
          where: scope,
          _count: { id: true },
        }),
        prisma.callSession.count({ where: scope }),
      ]);

      const aiConvIds = new Set(touchedConversations.map((e) => e.conversationId));

      let totalPipelineCents = 0;
      let aiInfluencedPipelineCents = 0;
      let aiInfluencedWonCents = 0;
      let aiInfluencedLeadsCount = 0;

      const channelPipeline = new Map<string, { conversations: number; pipelineCents: number; wonCents: number }>();
      for (const row of channelCounts) {
        channelPipeline.set(row.channel, { conversations: row._count.id, pipelineCents: 0, wonCents: 0 });
      }
      if (callCount > 0 && !channelPipeline.has('phone')) {
        channelPipeline.set('phone', { conversations: callCount, pipelineCents: 0, wonCents: 0 });
      } else if (callCount > 0 && channelPipeline.has('phone')) {
        channelPipeline.get('phone')!.conversations += callCount;
      }

      for (const lead of leads) {
        totalPipelineCents += lead.dealValueCents;
        const convs = lead.contact.conversations;
        const touchedByAi = convs.some((c) => aiConvIds.has(c.id));
        if (touchedByAi) {
          aiInfluencedLeadsCount += 1;
          aiInfluencedPipelineCents += lead.dealValueCents;
          if (lead.stage?.isWon) {
            aiInfluencedWonCents += lead.dealValueCents;
          }
        }
        const primaryChannel = convs[0]?.channel ?? 'email';
        const bucket = channelPipeline.get(primaryChannel) ?? { conversations: 0, pipelineCents: 0, wonCents: 0 };
        bucket.pipelineCents += lead.dealValueCents;
        if (lead.stage?.isWon) bucket.wonCents += lead.dealValueCents;
        channelPipeline.set(primaryChannel, bucket);
      }

      const totalAiSpendUsd = Number((aiSpendAgg._sum.estimatedCostUsd ?? 0).toFixed(4));
      const totalTelephonySpendUsd = Number(
        ((telephonySpendAgg._sum.customerChargeMicros ?? 0) / 1_000_000).toFixed(4)
      );
      const totalSpendUsd = Number((totalAiSpendUsd + totalTelephonySpendUsd).toFixed(4));
      const costPerBookedMeetingUsd =
        meetingsBooked > 0 ? Number((totalSpendUsd / meetingsBooked).toFixed(2)) : null;
      const roiMultiple =
        totalSpendUsd > 0 && aiInfluencedWonCents > 0
          ? Number(((aiInfluencedWonCents / 100) / totalSpendUsd).toFixed(1))
          : null;

      // Agent leaderboard
      const agentLeaderboard = agents
        .map((a) => {
          const stat = runsByAgent.find((r) => r.agentId === a.id);
          return {
            agentId: a.id,
            name: a.name,
            role: a.type,
            status: a.status,
            executionMode: a.executionMode,
            executions: stat?._count.id ?? 0,
            spendUsd: Number(((stat?._sum.costUsdMicros ?? 0) / 1_000_000).toFixed(4)),
            avgLatencyMs: Math.round(stat?._avg.latencyMs ?? 0),
          };
        })
        .sort((a, b) => b.executions - a.executions);

      res.json({
        success: true,
        data: {
          totalAiSpendUsd,
          totalTelephonySpendUsd,
          totalSpendUsd,
          totalAiRequests: aiSpendAgg._count.id,
          meetingsBooked,
          costPerBookedMeetingUsd,
          totalPipelineCents,
          aiInfluencedPipelineCents,
          aiInfluencedWonCents,
          aiInfluencedLeadsCount,
          roiMultiple,
          channelBreakdown: Array.from(channelPipeline.entries()).map(([channel, stats]) => ({
            channel,
            ...stats,
          })),
          agentLeaderboard,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/analytics/agency-rollup
 * Cross-workspace Agency Command Center rollup for all active workspaces in the organization.
 */
analyticsRouter.get(
  '/agency-rollup',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId } = req.tenant!;
      const since30d = new Date(Date.now() - 30 * 86_400_000);

      const workspaces = await prisma.workspace.findMany({
        where: { organizationId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, timezone: true, createdAt: true },
      });

      const rows = await Promise.all(
        workspaces.map(async (ws) => {
          const [
            leadsCount,
            openThreads,
            aiReplies30d,
            meetings30d,
            pipelineAgg,
            wonAgg,
            aiSpendAgg,
            connectedMailboxes,
          ] = await Promise.all([
            prisma.lead.count({ where: { organizationId, workspaceId: ws.id, deletedAt: null } }),
            prisma.conversation.count({
              where: {
                organizationId,
                workspaceId: ws.id,
                folder: 'INBOX',
                status: { notIn: ['ARCHIVED', 'CLOSED', 'RESOLVED'] },
              },
            }),
            prisma.message.count({
              where: {
                organizationId,
                conversation: { workspaceId: ws.id },
                senderType: 'AI_AGENT',
                direction: 'OUTBOUND',
                sentAt: { gte: since30d },
              },
            }),
            prisma.meeting.count({
              where: {
                organizationId,
                workspaceId: ws.id,
                status: { notIn: ['CANCELLED', 'NO_SHOW'] },
                createdAt: { gte: since30d },
              },
            }),
            prisma.lead.aggregate({
              where: { organizationId, workspaceId: ws.id, deletedAt: null },
              _sum: { dealValueCents: true },
            }),
            prisma.lead.aggregate({
              where: {
                organizationId,
                workspaceId: ws.id,
                deletedAt: null,
                stage: { isWon: true },
              },
              _sum: { dealValueCents: true },
            }),
            prisma.aIUsageRecord.aggregate({
              where: { organizationId, workspaceId: ws.id, createdAt: { gte: since30d } },
              _sum: { estimatedCostUsd: true },
            }),
            prisma.integration.count({
              where: {
                organizationId,
                workspaceId: ws.id,
                provider: { in: ['GMAIL', 'OUTLOOK', 'SMTP_IMAP'] },
                status: 'CONNECTED',
              },
            }),
          ]);

          return {
            workspaceId: ws.id,
            workspaceName: ws.name,
            timezone: ws.timezone,
            leadsCount,
            openThreads,
            aiReplies30d,
            meetings30d,
            pipelineValueCents: pipelineAgg._sum.dealValueCents ?? 0,
            wonValueCents: wonAgg._sum.dealValueCents ?? 0,
            aiSpend30dUsd: Number((aiSpendAgg._sum.estimatedCostUsd ?? 0).toFixed(4)),
            connectedMailboxes,
          };
        })
      );

      const totals = rows.reduce(
        (acc, r) => ({
          leadsCount: acc.leadsCount + r.leadsCount,
          openThreads: acc.openThreads + r.openThreads,
          aiReplies30d: acc.aiReplies30d + r.aiReplies30d,
          meetings30d: acc.meetings30d + r.meetings30d,
          pipelineValueCents: acc.pipelineValueCents + r.pipelineValueCents,
          wonValueCents: acc.wonValueCents + r.wonValueCents,
          aiSpend30dUsd: Number((acc.aiSpend30dUsd + r.aiSpend30dUsd).toFixed(4)),
        }),
        {
          leadsCount: 0,
          openThreads: 0,
          aiReplies30d: 0,
          meetings30d: 0,
          pipelineValueCents: 0,
          wonValueCents: 0,
          aiSpend30dUsd: 0,
        }
      );

      res.json({ success: true, data: { workspaces: rows, totals } });
    } catch (err) {
      next(err);
    }
  }
);
