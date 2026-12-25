import { Router } from 'express';
import { prisma } from '@neqtra/database';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const usageRouter = Router();

usageRouter.use(requireAuth, requireTenantContext);

async function computeTenantUsageSummary(organizationId: string) {
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1);
  startOfMonth.setUTCHours(0, 0, 0, 0);

  const [
    subscription,
    usersCount,
    workspacesCount,
    leadsCount,
    contactsCount,
    activeAgentsCount,
    activeWorkflowsCount,
    monthlyExecutionsCount,
    aiAgg,
  ] = await Promise.all([
    prisma.subscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    }),
    prisma.organizationMember.count({ where: { organizationId } }),
    prisma.workspace.count({ where: { organizationId, deletedAt: null } }),
    prisma.lead.count({ where: { organizationId, deletedAt: null } }),
    prisma.contact.count({ where: { organizationId, deletedAt: null } }),
    prisma.aIAgent.count({ where: { organizationId, deletedAt: null } }),
    prisma.workflow.count({ where: { organizationId, status: 'ACTIVE' } }),
    prisma.workflowExecution.count({
      where: { organizationId, startedAt: { gte: startOfMonth } },
    }),
    prisma.aIUsageRecord.aggregate({
      where: { organizationId, createdAt: { gte: startOfMonth } },
      _count: { id: true },
      _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true, creditsDeducted: true },
    }),
  ]);

  const plan = subscription?.plan;
  const limits = {
    maxUsers: plan?.maxUsers ?? 5,
    maxWorkspaces: plan?.maxWorkspaces ?? 1,
    maxAgents: plan?.maxAgents ?? 2,
    maxActiveWorkflows: plan?.maxActiveWorkflows ?? 5,
    monthlyExecutions: plan?.monthlyExecutions ?? 1000,
    monthlyAiCredits: plan?.monthlyAiCredits ?? 1000,
  };

  const aiRequests = aiAgg._count.id;
  const metrics = [
    { key: 'users', label: 'Team Members', used: usersCount, limit: limits.maxUsers },
    { key: 'workspaces', label: 'Workspaces', used: workspacesCount, limit: limits.maxWorkspaces },
    { key: 'agents', label: 'AI Agents', used: activeAgentsCount, limit: limits.maxAgents },
    { key: 'activeWorkflows', label: 'Active Workflows', used: activeWorkflowsCount, limit: limits.maxActiveWorkflows },
    { key: 'monthlyExecutions', label: 'Workflow Executions (Month)', used: monthlyExecutionsCount, limit: limits.monthlyExecutions },
    { key: 'aiCredits', label: 'AI Credits (Month)', used: aiAgg._sum.creditsDeducted ?? 0, limit: limits.monthlyAiCredits },
  ].map((m) => {
    const pct = m.limit > 0 ? Math.round((m.used / m.limit) * 100) : 0;
    const alertLevel = pct >= 100 ? 'EXHAUSTED' : pct >= 85 ? 'CRITICAL' : pct >= 70 ? 'WARNING' : 'OK';
    return { ...m, percentUsed: pct, alertLevel };
  });

  const alerts = metrics.filter((m) => m.alertLevel !== 'OK');

  return {
    planName: plan?.name ?? 'Starter (Default)',
    billingPeriodStart: startOfMonth.toISOString(),
    totals: {
      users: usersCount,
      workspaces: workspacesCount,
      leads: leadsCount,
      contacts: contactsCount,
      aiRequests,
      aiInputTokens: aiAgg._sum.inputTokens ?? 0,
      aiOutputTokens: aiAgg._sum.outputTokens ?? 0,
      estimatedAiCostUsd: Number((aiAgg._sum.estimatedCostUsd ?? 0).toFixed(6)),
    },
    metrics,
    alerts,
  };
}

usageRouter.get(
  '/',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const summary = await computeTenantUsageSummary(req.tenant!.organizationId);
      res.json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  }
);

usageRouter.get(
  '/limits',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const summary = await computeTenantUsageSummary(req.tenant!.organizationId);
      res.json({ success: true, data: summary.metrics });
    } catch (err) {
      next(err);
    }
  }
);

usageRouter.get(
  '/alerts',
  requirePermission('analytics:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const summary = await computeTenantUsageSummary(req.tenant!.organizationId);
      res.json({ success: true, data: summary.alerts });
    } catch (err) {
      next(err);
    }
  }
);
