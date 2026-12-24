import { prisma, type Prisma } from '@neqtra/database';
import { AppError } from '@neqtra/shared';

export type PlanQuotaResource = 'workspaces' | 'agents' | 'users' | 'workflows';

const DEFAULT_STARTER_LIMITS = {
  planName: 'Starter (Default)',
  maxUsers: 5,
  maxWorkspaces: 1,
  maxAgents: 2,
  maxActiveWorkflows: 5,
  monthlyExecutions: 1000,
};

/**
 * Enforces subscription plan quotas atomically inside a Prisma transaction using a
 * per-(organizationId, resource) PostgreSQL advisory lock so concurrent create requests
 * cannot race past plan limits.
 *
 * Q-4 policy: block new creates only — existing over-limit resources continue operating.
 */
export async function enforcePlanQuota(
  tx: Prisma.TransactionClient,
  organizationId: string,
  resource: PlanQuotaResource
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}), hashtext(${resource}))`;

  const sub = await tx.subscription.findUnique({
    where: { organizationId },
    include: { plan: true },
  });

  const plan = sub?.plan;
  const planName = plan?.name ?? DEFAULT_STARTER_LIMITS.planName;

  let used = 0;
  let limit = 0;
  let label = '';

  if (resource === 'workspaces') {
    limit = plan?.maxWorkspaces ?? DEFAULT_STARTER_LIMITS.maxWorkspaces;
    used = await tx.workspace.count({ where: { organizationId, deletedAt: null } });
    label = 'workspaces';
  } else if (resource === 'agents') {
    limit = plan?.maxAgents ?? DEFAULT_STARTER_LIMITS.maxAgents;
    used = await tx.aIAgent.count({ where: { organizationId, deletedAt: null } });
    label = 'AI agents';
  } else if (resource === 'users') {
    limit = plan?.maxUsers ?? DEFAULT_STARTER_LIMITS.maxUsers;
    const now = new Date();
    const [members, pendingInvites] = await Promise.all([
      tx.organizationMember.count({ where: { organizationId } }),
      tx.teamInvitation.count({
        where: { organizationId, status: 'PENDING', expiresAt: { gt: now } },
      }),
    ]);
    used = members + pendingInvites;
    label = 'team seats (including pending invitations)';
  } else if (resource === 'workflows') {
    limit = plan?.maxActiveWorkflows ?? DEFAULT_STARTER_LIMITS.maxActiveWorkflows;
    used = await tx.workflow.count({ where: { organizationId, status: 'ACTIVE' } });
    label = 'active workflows';
  }

  if (used >= limit) {
    throw new AppError(
      403,
      'PLAN_LIMIT_REACHED',
      `Your ${planName} plan allows up to ${limit} ${label} (currently ${used}). Upgrade your plan in Billing to add more.`,
      { resource, used, limit, planName }
    );
  }
}

export async function workflowRunsLeft(organizationId: string): Promise<number> {
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1);
  startOfMonth.setUTCHours(0, 0, 0, 0);
  const [sub, used] = await Promise.all([
    prisma.subscription.findUnique({
      where: { organizationId },
      select: { plan: { select: { monthlyExecutions: true } } },
    }),
    prisma.workflowExecution.count({ where: { organizationId, startedAt: { gte: startOfMonth } } }),
  ]);
  return (sub?.plan.monthlyExecutions ?? DEFAULT_STARTER_LIMITS.monthlyExecutions) - used;
}

export async function assertWorkflowRunsLeft(organizationId: string): Promise<void> {
  if ((await workflowRunsLeft(organizationId)) > 0) return;
  throw new AppError(
    403,
    'PLAN_LIMIT_REACHED',
    'Your plan has no workflow runs left this month. Upgrade your plan in Billing to continue.',
    { resource: 'monthlyExecutions' }
  );
}
