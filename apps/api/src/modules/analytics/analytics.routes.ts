import { Router } from 'express';
import { prisma } from '@neqtra/database';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const analyticsRouter = Router();

analyticsRouter.use(requireAuth, requireTenantContext);

/**
 * GET /api/v1/analytics/dashboard
 * All metrics are calculated exclusively from real PostgreSQL database records
 * scoped strictly to the authenticated tenant (organizationId + optional workspaceId).
 */
analyticsRouter.get(
  '/dashboard',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const daysParam = Number(req.query.days ?? 14);
      const days = Number.isFinite(daysParam) && daysParam > 0 && daysParam <= 90 ? daysParam : 14;
      const agentId = typeof req.query.agentId === 'string' && req.query.agentId.trim() ? req.query.agentId.trim() : undefined;

      const startOfToday = new Date();
      startOfToday.setUTCHours(0, 0, 0, 0);

      const rangeStart = new Date();
      rangeStart.setUTCDate(rangeStart.getUTCDate() - (days - 1));
      rangeStart.setUTCHours(0, 0, 0, 0);

      const tenantWhere = {
        organizationId,
        ...(workspaceId ? { workspaceId } : {}),
      };

      const [
        totalLeads,
        newLeadsToday,
        totalConversations,
        unreadConversations,
        aiRepliesSent,
        repliesAwaitingApproval,
        failedAiReplies,
        inboundHumanReplies,
        inboundAutoReplies,
        qualifiedLeads,
        meetingsBooked,
        activeAgents,
        agentsList,
        recentConversations,
        conversationsForChannels,
        leadsInRange,
        aiMessagesInRange,
        meetingsInRange,
      ] = await Promise.all([
        prisma.lead.count({ where: { ...tenantWhere, deletedAt: null } }),
        prisma.lead.count({
          where: { ...tenantWhere, deletedAt: null, createdAt: { gte: startOfToday } },
        }),
        prisma.conversation.count({ where: tenantWhere }),
        prisma.conversation.count({ where: { ...tenantWhere, unreadCount: { gt: 0 } } }),
        prisma.message.count({
          where: {
            organizationId,
            ...(workspaceId ? { conversation: { workspaceId } } : {}),
            senderType: 'AI_AGENT',
            direction: 'OUTBOUND',
          },
        }),
        prisma.approvalRequest.count({
          where: { ...tenantWhere, ...(agentId ? { agentId } : {}), status: 'PENDING' },
        }),
        prisma.message.count({
          where: {
            organizationId,
            ...(workspaceId ? { conversation: { workspaceId } } : {}),
            senderType: 'AI_AGENT',
            direction: 'OUTBOUND',
            deliveryStatus: 'FAILED',
          },
        }),
        prisma.message.count({
          where: {
            organizationId,
            ...(workspaceId ? { conversation: { workspaceId } } : {}),
            direction: 'INBOUND',
            senderType: 'CONTACT',
          },
        }),
        prisma.conversation.count({
          where: {
            ...tenantWhere,
            intent: 'OUT_OF_OFFICE',
          },
        }),
        prisma.lead.count({
          where: {
            ...tenantWhere,
            deletedAt: null,
            status: { in: ['Qualified', 'Meeting Booked', 'Proposal', 'Won'] },
          },
        }),
        prisma.meeting.count({
          where: {
            ...tenantWhere,
            status: { in: ['CONFIRMED', 'COMPLETED'] },
          },
        }),
        prisma.aIAgent.count({
          where: { ...tenantWhere, status: 'ACTIVE', deletedAt: null },
        }),
        prisma.aIAgent.findMany({
          where: { ...tenantWhere, deletedAt: null },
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
        prisma.conversation.findMany({
          where: tenantWhere,
          orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
          take: 6,
          include: {
            contact: {
              select: { firstName: true, lastName: true, email: true, company: true },
            },
          },
        }),
        prisma.conversation.findMany({
          where: tenantWhere,
          select: { channel: true, intent: true },
        }),
        prisma.lead.findMany({
          where: { ...tenantWhere, deletedAt: null, createdAt: { gte: rangeStart } },
          select: { createdAt: true },
        }),
        prisma.message.findMany({
          where: {
            organizationId,
            ...(workspaceId ? { conversation: { workspaceId } } : {}),
            senderType: 'AI_AGENT',
            createdAt: { gte: rangeStart },
          },
          select: { createdAt: true },
        }),
        prisma.meeting.findMany({
          where: { ...tenantWhere, createdAt: { gte: rangeStart } },
          select: { createdAt: true },
        }),
      ]);

      // Channel breakdown + Underfive-style Intent Funnel breakdown
      const channelMap = new Map<string, { total: number; positive: number }>();
      const intentBreakdown = {
        positive: { meetingRequest: 0, interested: 0, infoRequest: 0, referral: 0 },
        other: { followUp: 0, uncategorized: 0 },
        negative: { notInterested: 0, unsubscribe: 0, doNotContact: 0 },
      };

      for (const conv of conversationsForChannels) {
        const entry = channelMap.get(conv.channel) ?? { total: 0, positive: 0 };
        entry.total += 1;
        if (conv.intent === 'INTERESTED' || conv.intent === 'MEETING_REQUEST') {
          entry.positive += 1;
        }
        channelMap.set(conv.channel, entry);

        switch (conv.intent) {
          case 'MEETING_REQUEST':
            intentBreakdown.positive.meetingRequest += 1;
            break;
          case 'INTERESTED':
            intentBreakdown.positive.interested += 1;
            break;
          case 'REQUESTING_PRICING':
          case 'REQUESTING_INFO':
          case 'TECHNICAL_QUESTION':
            intentBreakdown.positive.infoRequest += 1;
            break;
          case 'PARTNERSHIP_INQUIRY':
          case 'EXISTING_CUSTOMER':
            intentBreakdown.positive.referral += 1;
            break;
          case 'NOT_INTERESTED':
            intentBreakdown.negative.notInterested += 1;
            break;
          case 'UNSUBSCRIBE':
            intentBreakdown.negative.unsubscribe += 1;
            break;
          case 'COMPLAINT':
            intentBreakdown.negative.doNotContact += 1;
            break;
          case 'FOLLOW_UP_LATER':
          case 'OUT_OF_OFFICE':
            intentBreakdown.other.followUp += 1;
            break;
          default:
            intentBreakdown.other.uncategorized += 1;
            break;
        }
      }

      const positiveTotal =
        intentBreakdown.positive.meetingRequest +
        intentBreakdown.positive.interested +
        intentBreakdown.positive.infoRequest +
        intentBreakdown.positive.referral;
      const positiveRate =
        conversationsForChannels.length > 0
          ? Number(((positiveTotal / conversationsForChannels.length) * 100).toFixed(1))
          : 0;

      const channelBreakdown = Array.from(channelMap.entries()).map(([channel, stats]) => ({
        channel,
        conversations: stats.total,
        positiveRate: stats.total > 0 ? Math.round((stats.positive / stats.total) * 100) : 0,
      }));

      // Daily time series
      const dailyMap = new Map<string, { leads: number; aiReplies: number; meetings: number }>();
      for (let i = 0; i < days; i++) {
        const d = new Date(rangeStart);
        d.setUTCDate(rangeStart.getUTCDate() + i);
        const key = d.toISOString().slice(0, 10);
        dailyMap.set(key, { leads: 0, aiReplies: 0, meetings: 0 });
      }
      for (const l of leadsInRange) {
        const key = l.createdAt.toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) bucket.leads += 1;
      }
      for (const m of aiMessagesInRange) {
        const key = m.createdAt.toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) bucket.aiReplies += 1;
      }
      for (const mt of meetingsInRange) {
        const key = mt.createdAt.toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) bucket.meetings += 1;
      }

      const dailyActivity = Array.from(dailyMap.entries()).map(([date, stats]) => ({
        date,
        ...stats,
      }));

      const conversionRate =
        totalLeads > 0 ? Number(((meetingsBooked / totalLeads) * 100).toFixed(1)) : 0;

      res.json({
        success: true,
        data: {
          totalLeads,
          newLeadsToday,
          totalConversations,
          unreadConversations,
          aiRepliesSent,
          repliesAwaitingApproval,
          qualifiedLeads,
          meetingsBooked,
          conversionRate,
          activeAgents,
          positiveRate,
          intentBreakdown,
          receivedBreakdown: {
            humanReplies: inboundHumanReplies,
            automatedReplies: inboundAutoReplies,
          },
          sentBreakdown: {
            sent: aiRepliesSent,
            pending: repliesAwaitingApproval,
            failed: failedAiReplies,
          },
          agentsSummary: agentsList.map((a) => ({
            id: a.id,
            name: a.name,
            status: a.status,
            type: a.type,
            executionMode: a.executionMode,
            executionsCount: a._count.executions,
            approvalsCount: a._count.approvals,
          })),
          channelBreakdown,
          dailyActivity,
          recentConversations: recentConversations.map((c) => ({
            id: c.id,
            contactName: `${c.contact.firstName} ${c.contact.lastName ?? ''}`.trim(),
            contactEmail: c.contact.email,
            company: c.contact.company,
            channel: c.channel,
            status: c.status,
            intent: c.intent,
            lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
            unreadCount: c.unreadCount,
          })),
        },
      });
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

      const reps = await Promise.all(
        members.map(async (m) => {
          const [leadsAssigned, dealsWon, openThreads] = await Promise.all([
            prisma.lead.count({ where: { organizationId, ownerId: m.userId, deletedAt: null } }),
            prisma.lead.aggregate({
              where: { organizationId, ownerId: m.userId, deletedAt: null, stage: { isWon: true } },
              _count: { id: true },
              _sum: { dealValueCents: true },
            }),
            prisma.conversation.count({
              where: {
                organizationId,
                assignedToId: m.userId,
                status: { notIn: ['ARCHIVED', 'CLOSED', 'RESOLVED'] },
              },
            }),
          ]);
          return {
            userId: m.userId,
            fullName: m.user.fullName,
            role: m.role,
            leadsAssigned,
            dealsWon: dealsWon._count.id,
            wonValueCents: dealsWon._sum.dealValueCents ?? 0,
            openThreads,
          };
        })
      );

      res.json({ success: true, data: reps });
    } catch (err) {
      next(err);
    }
  }
);
