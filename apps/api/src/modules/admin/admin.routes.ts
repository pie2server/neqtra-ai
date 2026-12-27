import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type AIProviderType, type Prisma, type Subscription } from '@neqtra/database';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  decryptSecret,
  encryptSecret,
  hashPassword,
  slugify,
} from '@neqtra/shared';
import { DEFAULT_MODELS, type ProviderKind } from '@neqtra/ai-engine';
import { ALL_ADMIN_PERMISSIONS, hasAdminPermission, type AdminPermission } from '@neqtra/types';
import { env } from '../../config/env.js';
import {
  requireAdminPermission,
  requireAuth,
  requirePlatformAdmin,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { getAIEngine } from '../ai/ai.runtime.js';
import { allowsPrivateNetworkFor, assertSafeExternalUrl } from '../../lib/ssrf.js';
import {
  assertOwnerWouldRemain,
  revokeIneligibleMemberApiKeys,
  revokeStaleMemberInvitations,
  withOrgOwnershipLock,
} from '../../lib/org-ownership.js';
import { DEFAULT_PIPELINE_STAGES } from '../auth/auth.routes.js';
import { getRedisHealth } from '../../lib/redis.js';
import { getBullMQQueueMetrics } from '../../workers/queues.js';
import { getWorkerTelemetry } from '../../workers/scheduler.js';
import { adminOperationsRouter } from './admin-operations.routes.js';
import { adminGovernanceRouter } from './admin-governance.routes.js';
import { adminServicesRouter } from './admin-services.routes.js';
import { adminStudioRouter } from './admin-studio.routes.js';
import { adminTelephonyRouter } from './admin-telephony.routes.js';
import { applyLedgeredCreditChange } from '../../lib/credit-ledger.js';
import { deleteLeftBehind } from '../../lib/delete-organization.js';
import { releaseOrganizationLines } from '../receptionist/receptionist.service.js';
import { eraseRecordings } from '../dialer/recording-storage.service.js';
import { TWO_FACTOR_OFF } from '../../lib/two-factor.js';
import { sendSecurityNotice } from '../auth/account-emails.js';
import { sendPasswordReset } from '../../lib/password-reset.js';
import { passwordProblem } from '../../lib/password-policy.js';
import { endStripeSubscription } from '../billing/stripe.js';
import { adminCan, estimatedMrr, paging, subscriptionBillingOmit } from './admin-access.js';

export const adminRouter = Router();

const FULL_ADMIN = ['*', 'admin:*'];
const GRANTABLE_ADMIN_PERMISSIONS = new Set<string>([
  ...FULL_ADMIN,
  ...ALL_ADMIN_PERMISSIONS,
  ...ALL_ADMIN_PERMISSIONS.map((p) => p.split(':').slice(0, 2).join(':') + ':*'),
]);

/** An admin may only grant (or act on holders of) permissions they hold themselves. */
function adminCovers(actorPermissions: string[], permission: string): boolean {
  if (actorPermissions.some((p) => FULL_ADMIN.includes(p))) return true;
  if (FULL_ADMIN.includes(permission)) return false;
  if (permission.endsWith(':*')) return actorPermissions.includes(permission);
  return hasAdminPermission(true, actorPermissions, permission as AdminPermission);
}

/** A scoped admin cannot act on (edit, disable, log out) an admin holding permissions it lacks. */
function assertCanManageUser(
  actorPermissions: string[],
  target: { isPlatformAdmin: boolean; adminPermissions: string[] }
): void {
  if (target.isPlatformAdmin && !target.adminPermissions.every((p) => adminCovers(actorPermissions, p))) {
    throw new AppError(403, 'TARGET_MORE_PRIVILEGED', 'You cannot modify an admin who holds permissions you do not have');
  }
}

/** Index in ORG_ROLES; lower is more privileged. */
const roleRank = (role: string) => ORG_ROLES.indexOf(role as (typeof ORG_ROLES)[number]);

/** Ends a subscription the customer pays through Stripe; others have nothing to stop. */
async function stopCharging(sub: Subscription | null): Promise<void> {
  if (sub?.provider === 'STRIPE' && sub.externalSubId && sub.status !== 'CANCELLED') {
    await endStripeSubscription(sub.externalSubId, { creditUnusedTime: false });
  }
}

// Strictly protected: ONLY Platform Super Admins can access /api/v1/admin/*
adminRouter.use(requireAuth, requirePlatformAdmin);

const ORG_STATUSES = ['ACTIVE', 'TRIAL', 'SUSPENDED', 'CANCELLED'] as const;
const SUB_STATUSES = [
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
  'GRACE_PERIOD',
  'CANCELLED',
  'PAUSED',
] as const;
const ORG_ROLES = [
  'ORG_OWNER',
  'AGENCY_ADMIN',
  'SALES_MANAGER',
  'SALES_REP',
  'VIEWER',
] as const;
const PROVIDER_TYPES = [
  'OPENAI',
  'GEMINI',
  'ANTHROPIC',
  'OLLAMA',
  'OPENAI_COMPATIBLE',
] as const;

function sanitizeAdminProvider(p: {
  id: string;
  organizationId: string | null;
  name: string;
  type: AIProviderType;
  baseUrl: string | null;
  encryptedApiKey: string | null;
  defaultModelKey: string | null;
  fallbackModelKey: string | null;
  timeoutMs: number;
  maxTokensLimit: number;
  defaultTemperature: number;
  status: string;
  lastTestedAt: Date | null;
  lastError: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  models?: unknown[];
}) {
  return {
    id: p.id,
    scope: p.organizationId ? 'organization' : 'platform',
    organizationId: p.organizationId,
    name: p.name,
    type: p.type,
    baseUrl: p.baseUrl,
    hasApiKey: Boolean(p.encryptedApiKey),
    defaultModelKey: p.defaultModelKey,
    fallbackModelKey: p.fallbackModelKey,
    timeoutMs: p.timeoutMs,
    maxTokensLimit: p.maxTokensLimit,
    defaultTemperature: p.defaultTemperature,
    status: p.status,
    lastTestedAt: p.lastTestedAt,
    lastError: p.lastError,
    isEnabled: p.isEnabled,
    isDefault: p.isDefault,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    models: p.models ?? [],
  };
}

// ============================================================================
// 1. PLATFORM OVERVIEW & SYSTEM HEALTH
// ============================================================================

adminRouter.get(
  '/overview',
  requireAdminPermission('admin:overview:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30) || 30));
      const since = new Date(Date.now() - days * 86_400_000);

      const [
        totalTenants,
        activeTenants,
        trialTenants,
        suspendedTenants,
        totalUsers,
        activeUsersWindow,
        newRegistrations,
        totalWorkspaces,
        totalLeads,
        totalConversations,
        totalMeetings,
        { mrrCents, activeSubscriptions },
        trialSubsCount,
        cancelledSubsCount,
        pastDueSubsCount,
        paymentsPaid,
        paymentsFailedCount,
        paymentsRefunded,
        aiUsage,
        aiUsageWindow,
        aiByModel,
        agentExecTotal,
        agentExecFailed,
        workflowExecutions,
        emailFailuresCount,
        integrationErrorsCount,
        redis,
        bullmq,
        recentTenants,
        recentUsers,
      ] = await Promise.all([
        prisma.organization.count({ where: { deletedAt: null } }),
        prisma.organization.count({ where: { deletedAt: null, status: 'ACTIVE' } }),
        prisma.organization.count({ where: { deletedAt: null, status: 'TRIAL' } }),
        prisma.organization.count({ where: { deletedAt: null, status: 'SUSPENDED' } }),
        prisma.user.count({ where: { deletedAt: null } }),
        prisma.user.count({ where: { deletedAt: null, lastLoginAt: { gte: since } } }),
        prisma.user.count({ where: { deletedAt: null, createdAt: { gte: since } } }),
        prisma.workspace.count({ where: { deletedAt: null } }),
        prisma.lead.count({ where: { deletedAt: null } }),
        prisma.conversation.count(),
        prisma.meeting.count(),
        estimatedMrr(),
        prisma.subscription.count({ where: { status: 'TRIALING' } }),
        prisma.subscription.count({ where: { status: 'CANCELLED' } }),
        prisma.subscription.count({ where: { status: { in: ['PAST_DUE', 'GRACE_PERIOD'] } } }),
        prisma.paymentTransaction.aggregate({
          where: { status: { in: ['PAID', 'SUCCEEDED'] }, createdAt: { gte: since } },
          _sum: { amountCents: true },
          _count: { id: true },
        }),
        prisma.paymentTransaction.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
        prisma.paymentTransaction.aggregate({
          where: { status: 'REFUNDED', createdAt: { gte: since } },
          _sum: { amountCents: true },
          _count: { id: true },
        }),
        prisma.aIUsageRecord.aggregate({
          _count: { id: true },
          _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
        }),
        prisma.aIUsageRecord.aggregate({
          where: { createdAt: { gte: since } },
          _count: { id: true },
          _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
        }),
        prisma.aIUsageRecord.groupBy({
          by: ['providerType', 'modelKey'],
          where: { createdAt: { gte: since } },
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
          orderBy: { _count: { id: 'desc' } },
          take: 8,
        }),
        prisma.agentExecution.count({ where: { createdAt: { gte: since } } }),
        prisma.agentExecution.count({ where: { createdAt: { gte: since }, status: 'FAILED' } }),
        prisma.workflowExecution.count(),
        prisma.message.count({
          where: { deliveryStatus: { in: ['FAILED', 'BOUNCED'] }, createdAt: { gte: since } },
        }),
        prisma.integration.count({ where: { status: { in: ['ERROR', 'EXPIRED', 'REQUIRES_REAUTH'] } } }),
        getRedisHealth(),
        getBullMQQueueMetrics(),
        prisma.organization.findMany({
          where: { deletedAt: null },
          include: {
            subscription: {
              omit: subscriptionBillingOmit(req),
              include: { plan: { select: { name: true, code: true } } },
            },
            _count: { select: { members: true, workspaces: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        prisma.user.findMany({
          where: { deletedAt: null },
          select: {
            id: true,
            email: true,
            fullName: true,
            isPlatformAdmin: true,
            lastLoginAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
      ]);

      const arrCents = mrrCents * 12;
      const totalTokens = (aiUsage._sum.inputTokens ?? 0) + (aiUsage._sum.outputTokens ?? 0);

      const nowDate = new Date();
      const inThreeDays = new Date(nowDate.getTime() + 3 * 86_400_000);
      const [trialExpiringSoonCount, trialExpiredCount] = await Promise.all([
        prisma.subscription.count({
          where: {
            status: 'TRIALING',
            currentPeriodEnd: { gte: nowDate, lte: inThreeDays },
          },
        }),
        prisma.subscription.count({
          where: {
            status: { in: ['TRIALING', 'PAST_DUE'] },
            currentPeriodEnd: { lt: nowDate },
          },
        }),
      ]);
      const workerTelemetry = getWorkerTelemetry();

      res.json({
        success: true,
        data: {
          days,
          totalTenants,
          activeTenants,
          payingTenants: activeSubscriptions,
          trialTenants,
          suspendedTenants,
          totalUsers,
          activeUsersWindow,
          newRegistrations,
          totalWorkspaces,
          totalLeads,
          totalConversations,
          totalMeetings,
          mrrCents,
          arrCents,
          subscriptionsBreakdown: {
            active: activeSubscriptions,
            trial: trialSubsCount,
            cancelled: cancelledSubsCount,
            pastDue: pastDueSubsCount,
          },
          trialFunnel: {
            activeTrials: trialSubsCount,
            expiringSoon: trialExpiringSoonCount,
            expiredTrials: trialExpiredCount,
            paidActive: activeSubscriptions,
          },
          workerTelemetry,
          revenueActual: {
            collectedCents: paymentsPaid._sum.amountCents ?? 0,
            collectedCount: paymentsPaid._count.id,
            failedPaymentsCount: paymentsFailedCount,
            refundedCents: paymentsRefunded._sum.amountCents ?? 0,
            refundedCount: paymentsRefunded._count.id,
          },
          aiRequests: aiUsage._count.id,
          totalTokens,
          estimatedAiCostUsd: Number((aiUsage._sum.estimatedCostUsd ?? 0).toFixed(4)),
          aiWindow: {
            requests: aiUsageWindow._count.id,
            inputTokens: aiUsageWindow._sum.inputTokens ?? 0,
            outputTokens: aiUsageWindow._sum.outputTokens ?? 0,
            estimatedCostUsd: Number((aiUsageWindow._sum.estimatedCostUsd ?? 0).toFixed(4)),
          },
          usageByModel: aiByModel.map((m) => ({
            providerType: m.providerType,
            modelKey: m.modelKey,
            requests: m._count.id,
            tokens: (m._sum.inputTokens ?? 0) + (m._sum.outputTokens ?? 0),
            estimatedCostUsd: Number((m._sum.estimatedCostUsd ?? 0).toFixed(4)),
          })),
          agentsHealth: {
            executionsWindow: agentExecTotal,
            failedWindow: agentExecFailed,
            successRate:
              agentExecTotal > 0
                ? Number((((agentExecTotal - agentExecFailed) / agentExecTotal) * 100).toFixed(1))
                : null,
          },
          workflowExecutions,
          platformOps: {
            redisConnected: redis.connected,
            bullmqAvailable: bullmq.available,
            queues: bullmq.queues,
            emailFailuresCount,
            integrationErrorsCount,
          },
          recentTenants,
          recentUsers,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  '/system-health',
  requireAdminPermission('admin:overview:read'),
  async (_req, res, next) => {
    try {
      const start = Date.now();
      await prisma.$queryRaw`SELECT 1`;
      const dbLatencyMs = Date.now() - start;
      const mem = process.memoryUsage();
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const [
        organizations,
        users,
        workspaces,
        leads,
        redis,
        bullmq,
        integTotal,
        integErrors,
        aiTotal,
        aiErrors,
        emailFailures24h,
        webhookFailures24h,
        failedExecs,
      ] = await Promise.all([
        prisma.organization.count({ where: { deletedAt: null } }),
        prisma.user.count({ where: { deletedAt: null } }),
        prisma.workspace.count({ where: { deletedAt: null } }),
        prisma.lead.count({ where: { deletedAt: null } }),
        getRedisHealth(),
        getBullMQQueueMetrics(),
        prisma.integration.count(),
        prisma.integration.count({ where: { status: { in: ['ERROR', 'EXPIRED', 'REQUIRES_REAUTH'] } } }),
        prisma.aIProvider.count({ where: { isEnabled: true } }),
        prisma.aIProvider.count({ where: { isEnabled: true, status: 'ERROR' } }),
        prisma.message.count({
          where: { deliveryStatus: { in: ['FAILED', 'BOUNCED'] }, createdAt: { gte: since24h } },
        }),
        prisma.webhookEvent.count({
          where: { OR: [{ verified: false }, { error: { not: null } }], createdAt: { gte: since24h } },
        }),
        prisma.workflowExecution.findMany({
          where: { status: 'FAILED' },
          select: { id: true, workflowId: true, error: true, startedAt: true },
          orderBy: { startedAt: 'desc' },
          take: 15,
        }),
      ]);

      res.json({
        success: true,
        data: {
          status: redis.connected ? 'healthy' : 'degraded',
          database: { status: 'connected', latencyMs: dbLatencyMs },
          redis,
          bullmq,
          worker: getWorkerTelemetry(),
          storage: {
            configured: Boolean(process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY),
            bucket: process.env.S3_BUCKET ?? null,
          },
          integrationsHealth: { total: integTotal, errors: integErrors },
          aiProvidersHealth: { total: aiTotal, errors: aiErrors },
          emailFailures24h,
          webhookFailures24h,
          recentFailedWorkflows: failedExecs,
          process: {
            uptimeSec: Math.round(process.uptime()),
            rssMb: Math.round(mem.rss / 1024 / 1024),
            heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
            nodeVersion: process.version,
          },
          counts: { organizations, users, workspaces, leads },
          timestamp: new Date().toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2. TENANTS, SUBSCRIPTIONS & WORKSPACE CONTROL
// ============================================================================

adminRouter.get('/tenants', requireAdminPermission('admin:orgs:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const statusFilter = ORG_STATUSES.includes(statusParam as (typeof ORG_STATUSES)[number])
      ? (statusParam as (typeof ORG_STATUSES)[number])
      : undefined;

    const { args, meta } = paging(req.query, 100, 500);
    const where: Prisma.OrganizationWhereInput = {
      deletedAt: null,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { billingEmail: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const total = await prisma.organization.count({ where });
    const tenants = await prisma.organization.findMany({
      where,
      include: {
        subscription: { omit: subscriptionBillingOmit(req), include: { plan: true } },
        workspaces: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { id: true, name: true, slug: true, timezone: true },
        },
        _count: {
          select: {
            members: true,
            workspaces: true,
            apiKeys: adminCan(req, 'admin:security:read'), // API keys are security data
            featureFlags: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...args,
    });

    res.json({ success: true, data: tenants, meta: meta(total) });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/tenants/:id', requireAdminPermission('admin:orgs:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = String(req.params.id);
    // Same rules as GET /organizations/:id: each sensitive block needs its own permission and is not
    // queried without it.
    const access = { aiUsage: adminCan(req, 'admin:ai:read'), security: adminCan(req, 'admin:security:read') };
    const tenant = await prisma.organization.findFirst({
      where: { id: tenantId, deletedAt: null },
      include: {
        subscription: { omit: subscriptionBillingOmit(req), include: { plan: true } },
        workspaces: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
        members: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                fullName: true,
                isPlatformAdmin: true,
                lastLoginAt: true,
                deletedAt: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        featureFlags: { orderBy: { key: 'asc' } },
      },
    });
    if (!tenant) throw new NotFoundError('Organization');

    const [aiUsage, auditLogs, leadsCount, conversationsCount, agentsCount, workflowsCount, meetingsCount] =
      await Promise.all([
        access.aiUsage
          ? prisma.aIUsageRecord.aggregate({
              where: { organizationId: tenant.id },
              _count: { id: true },
              _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
            })
          : { _count: { id: 0 }, _sum: { estimatedCostUsd: 0, inputTokens: 0, outputTokens: 0 } },
        access.security
          ? prisma.auditLog.findMany({
              where: { organizationId: tenant.id },
              include: { user: { select: { email: true, fullName: true } } },
              orderBy: { createdAt: 'desc' },
              take: 25,
            })
          : [],
        prisma.lead.count({ where: { organizationId: tenant.id, deletedAt: null } }),
        prisma.conversation.count({ where: { organizationId: tenant.id } }),
        prisma.aIAgent.count({ where: { organizationId: tenant.id, deletedAt: null } }),
        prisma.workflow.count({ where: { organizationId: tenant.id } }),
        prisma.meeting.count({ where: { organizationId: tenant.id } }),
      ]);

    res.json({
      success: true,
      data: {
        ...tenant,
        access,
        _count: {
          leads: leadsCount,
          conversations: conversationsCount,
          aiAgents: agentsCount,
          workflows: workflowsCount,
          meetings: meetingsCount,
        },
        aiUsage: {
          requests: aiUsage._count.id,
          inputTokens: aiUsage._sum.inputTokens ?? 0,
          outputTokens: aiUsage._sum.outputTokens ?? 0,
          estimatedCostUsd: Number((aiUsage._sum.estimatedCostUsd ?? 0).toFixed(4)),
        },
        auditLogs,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/tenants', requireAdminPermission('admin:orgs:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().trim().min(2).max(100),
        billingEmail: z.string().trim().email().optional(),
        workspaceName: z.string().trim().min(2).max(100).default('Primary Sales Workspace'),
        planCode: z.string().trim().default('starter'),
        status: z.enum(ORG_STATUSES).default('ACTIVE'),
        ownerEmail: z.string().trim().email().toLowerCase().optional(),
        /** Only used when no account has this email yet */
        ownerFullName: z.string().trim().max(100).optional(),
        ownerPassword: z.string().max(128).optional(),
      })
      .parse(req.body);

    let ownerUserId = req.auth!.userId;
    let newOwner: { email: string; fullName: string; passwordHash: string } | null = null;
    if (input.ownerEmail) {
      const owner = await prisma.user.findUnique({
        where: { email: input.ownerEmail },
        select: { id: true },
      });
      if (owner) {
        ownerUserId = owner.id;
      } else if (!input.ownerFullName || !input.ownerPassword) {
        throw new AppError(
          404,
          'USER_NOT_FOUND',
          `No user found with email ${input.ownerEmail}. Enter a full name and password to create one.`
        );
      } else {
        if (!adminCan(req, 'admin:users:manage')) {
          throw new ForbiddenError('Creating the owner account requires admin:users:manage permission.');
        }
        const problem = passwordProblem(input.ownerPassword, input.ownerEmail);
        if (problem) throw new ValidationError(problem);
        newOwner = {
          email: input.ownerEmail,
          fullName: input.ownerFullName,
          passwordHash: await hashPassword(input.ownerPassword),
        };
      }
    }
    const ownerAccount = newOwner
      ? null
      : await prisma.user.findUnique({
          where: { id: ownerUserId },
          select: { isPlatformAdmin: true },
        });
    if (ownerAccount?.isPlatformAdmin) {
      throw new AppError(
        400,
        'ADMIN_TENANT_OWNERSHIP_BLOCKED',
        'Tenant owner must be a customer account (ownerEmail), not a platform admin'
      );
    }

    const plan = await prisma.plan.findUnique({ where: { code: input.planCode } });
    if (!plan) throw new NotFoundError('Plan');
    const baseSlug = slugify(input.name) || 'org';
    const uniqueSlug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;

    const created = await prisma.$transaction(async (tx) => {
      if (newOwner) {
        ownerUserId = (await tx.user.create({ data: newOwner, select: { id: true } })).id;
      }
      const org = await tx.organization.create({
        data: {
          name: input.name,
          slug: uniqueSlug,
          billingEmail: input.billingEmail ?? input.ownerEmail ?? null,
          status: input.status,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: ownerUserId,
          role: 'ORG_OWNER',
        },
      });

      const workspace = await tx.workspace.create({
        data: {
          organizationId: org.id,
          name: input.workspaceName,
          slug: slugify(input.workspaceName) || 'primary',
          timezone: 'UTC',
        },
      });

      await tx.pipeline.create({
        data: {
          organizationId: org.id,
          workspaceId: workspace.id,
          name: 'Default Sales Pipeline',
          isDefault: true,
          stages: { create: DEFAULT_PIPELINE_STAGES },
        },
      });

      await tx.subscription.create({
        data: {
          organizationId: org.id,
          planId: plan.id,
          provider: 'MANUAL',
          status: input.status === 'TRIAL' ? 'TRIALING' : 'ACTIVE',
          creditsRemaining: plan.monthlyAiCredits,
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          userId: req.auth!.userId,
          action: 'ADMIN_TENANT_CREATED',
          resource: 'Organization',
          resourceId: org.id,
          details: { name: org.name, planCode: input.planCode, ownerUserId, ownerCreated: Boolean(newOwner) },
        },
      });

      return org;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/tenants/:id', requireAdminPermission('admin:orgs:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().trim().min(2).max(100).optional(),
        billingEmail: z.string().trim().email().nullable().optional(),
        // Suspending needs a reason, so it has its own endpoint
        status: z.enum(['ACTIVE', 'TRIAL', 'CANCELLED']).optional(),
      })
      .parse(req.body);

    const org = await prisma.organization.findFirst({
      where: { id: String(req.params.id), deletedAt: null },
    });
    if (!org) throw new NotFoundError('Organization');
    if (input.status && org.status === 'SUSPENDED') {
      throw new ConflictError('This customer is suspended. Reactivate it first.');
    }

    const updated = await prisma.organization.update({
      where: { id: org.id },
      data: input,
    });

    await prisma.auditLog.create({
      data: {
        organizationId: org.id,
        userId: req.auth!.userId,
        action: 'TENANT_UPDATED',
        resource: 'Organization',
        resourceId: org.id,
        details: input,
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/tenants/:id/suspend', requireAdminPermission('admin:orgs:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const org = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
    if (!org) throw new NotFoundError('Organization');
    if (org.status === 'SUSPENDED') throw new ConflictError('This customer is already suspended.');
    const own = await prisma.organizationMember.count({
      where: { organizationId: org.id, userId: req.auth!.userId },
    });
    if (own) throw new ConflictError('This is your own business, so you can’t suspend it.');

    const updated = await prisma.organization.update({
      where: { id: org.id },
      data: { status: 'SUSPENDED' },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: org.id,
        userId: req.auth!.userId,
        action: 'TENANT_SUSPENDED',
        resource: 'Organization',
        resourceId: org.id,
        details: { reason, previousStatus: org.status },
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/tenants/:id/reactivate', requireAdminPermission('admin:orgs:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const org = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
    if (!org) throw new NotFoundError('Organization');
    if (org.status !== 'SUSPENDED') throw new ConflictError('This customer is not suspended.');

    // Back to what it was, so a trial stays a trial
    const suspension = await prisma.auditLog.findFirst({
      where: { organizationId: org.id, action: 'TENANT_SUSPENDED' },
      orderBy: { createdAt: 'desc' },
    });
    const { data: previous } = z
      .object({ previousStatus: z.enum(['ACTIVE', 'TRIAL', 'CANCELLED']) })
      .safeParse(suspension?.details);
    const updated = await prisma.organization.update({
      where: { id: org.id },
      data: { status: previous?.previousStatus ?? 'ACTIVE' },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: org.id,
        userId: req.auth!.userId,
        action: 'TENANT_REACTIVATED',
        resource: 'Organization',
        resourceId: org.id,
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete(
  '/organizations/:id',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const orgId = String(req.params.id);
      const deleteUsersParam =
        req.query.deleteUsers !== undefined
          ? String(req.query.deleteUsers) === 'true'
          : req.body?.deleteUsers !== false;

      if (
        deleteUsersParam &&
        !hasAdminPermission(
          Boolean(req.auth?.isPlatformAdmin),
          req.auth?.adminPermissions,
          'admin:users:manage'
        )
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Deleting organization users requires admin:users:manage permission.');
      }

      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        include: {
          subscription: true,
          members: {
            include: {
              user: {
                select: {
                  id: true,
                  email: true,
                  isPlatformAdmin: true,
                  memberships: { select: { organizationId: true } },
                },
              },
            },
          },
        },
      });
      if (!org) throw new NotFoundError('Organization');

      // Guard: never delete an org the acting admin is currently a member of
      if (org.members.some((m) => m.userId === req.auth!.userId)) {
        throw new ConflictError('You cannot delete an organization you belong to.');
      }

      // Collect non-admin users who belong exclusively to this organization
      const exclusiveUserTargets = deleteUsersParam
        ? org.members
            .map((m) => m.user)
            .filter(
              (u) =>
                !u.isPlatformAdmin &&
                u.id !== req.auth!.userId &&
                u.memberships.every((mem) => mem.organizationId === orgId)
            )
        : [];
      const exclusiveUserIds = Array.from(new Set(exclusiveUserTargets.map((u) => u.id)));
      const deletedUserEmails = Array.from(new Set(exclusiveUserTargets.map((u) => u.email)));

      // Before anything is deleted: a customer that is gone here must not keep being charged
      await stopCharging(org.subscription);

      // Otherwise the AI would go on answering for a customer that is gone
      await releaseOrganizationLines(orgId);
      const { failed } = await eraseRecordings(orgId);
      if (failed > 0) {
        throw new AppError(
          502,
          'RECORDINGS_NOT_DELETED',
          `${failed} call recordings could not be erased from storage, so nothing else was deleted. Try again in a moment.`
        );
      }

      await prisma.$transaction(async (tx) => {
        await deleteLeftBehind(tx, orgId);
        // Delete leads first so PipelineStage (onDelete: Restrict) cascades cleanly with Organization
        await tx.lead.deleteMany({ where: { organizationId: orgId } });
        // Delete organization (cascades workspaces, memberships, subscriptions, agents, conversations, etc.)
        await tx.organization.delete({ where: { id: orgId } });

        if (exclusiveUserIds.length > 0) {
          await tx.refreshToken.deleteMany({ where: { userId: { in: exclusiveUserIds } } });
          await tx.user.deleteMany({ where: { id: { in: exclusiveUserIds } } });
        }

        await tx.auditLog.create({
          data: {
            userId: req.auth!.userId,
            action: 'ADMIN_ORGANIZATION_DELETED',
            resource: 'Organization',
            resourceId: orgId,
            details: {
              organizationName: org.name,
              organizationSlug: org.slug,
              deleteUsers: deleteUsersParam,
              deletedUsersCount: exclusiveUserIds.length,
              deletedUserEmails,
            },
          },
        });
      }, { timeout: 120_000 });

      res.json({
        success: true,
        data: {
          deleted: true,
          organizationId: orgId,
          organizationName: org.name,
          deletedUsersCount: exclusiveUserIds.length,
          deletedUserEmails,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch('/tenants/:id/subscription', requireAdminPermission('admin:billing:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        planCode: z.string().trim().optional(),
        planId: z.string().uuid().optional(),
        status: z.enum(SUB_STATUSES).optional(),
        creditsRemaining: z.coerce.number().int().min(0).optional(),
        addCredits: z.coerce.number().int().optional(),
        extendDays: z.coerce.number().int().min(1).max(3650).optional(),
      })
      .parse(req.body);

    const org = await prisma.organization.findFirst({
      where: { id: String(req.params.id), deletedAt: null },
      include: { subscription: true },
    });
    if (!org) throw new NotFoundError('Organization');

    let targetPlan = null;
    if (input.planId) {
      targetPlan = await prisma.plan.findUnique({ where: { id: input.planId } });
    } else if (input.planCode) {
      targetPlan = await prisma.plan.findUnique({ where: { code: input.planCode } });
    }
    if ((input.planId || input.planCode) && !targetPlan) {
      throw new NotFoundError('Plan');
    }

    const existingSub = org.subscription;
    const paysThroughStripe =
      existingSub?.provider === 'STRIPE' && existingSub.externalSubId && existingSub.status !== 'CANCELLED';
    if (paysThroughStripe && targetPlan && targetPlan.id !== existingSub.planId) {
      throw new ConflictError(
        'This customer pays through Stripe, which would put them back on the old plan at the next payment. They can change plan in Billing, or you can cancel this subscription first.'
      );
    }
    if (input.status === 'CANCELLED') await stopCharging(existingSub);
    const basePeriodEnd =
      existingSub?.currentPeriodEnd && existingSub.currentPeriodEnd > new Date()
        ? existingSub.currentPeriodEnd
        : new Date();
    const nextPeriodEnd = input.extendDays
      ? new Date(basePeriodEnd.getTime() + input.extendDays * 24 * 60 * 60 * 1000)
      : existingSub?.currentPeriodEnd ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const creditChange =
      typeof input.creditsRemaining === 'number'
        ? (_current: number) => input.creditsRemaining!
        : typeof input.addCredits === 'number'
          ? (current: number) => Math.max(0, current + input.addCredits!)
          : null;
    const nextCredits =
      creditChange?.(existingSub?.creditsRemaining ?? 0) ??
      (targetPlan && !existingSub ? targetPlan.monthlyAiCredits : undefined);

    let sub;
    if (existingSub) {
      sub = await prisma.$transaction(async (tx) => {
        // Balance changes are computed from the row-locked current balance and recorded in the
        // credit ledger, never written blind from a value the client loaded earlier.
        if (creditChange) {
          await applyLedgeredCreditChange(tx, {
            organizationId: org.id,
            adminUserId: req.auth!.userId,
            idempotencyKey: `subscription-override:${crypto.randomUUID()}`,
            reason:
              typeof input.creditsRemaining === 'number'
                ? 'Admin subscription override: set balance'
                : 'Admin subscription override: add credits',
            nextBalance: creditChange,
          });
        }
        return tx.subscription.update({
          where: { id: existingSub.id },
          data: {
            ...(targetPlan ? { planId: targetPlan.id } : {}),
            ...(input.status ? { status: input.status } : {}),
            ...(input.extendDays ? { currentPeriodEnd: nextPeriodEnd } : {}),
          },
          include: { plan: true },
        });
      });
    } else {
      const fallbackPlan =
        targetPlan ?? (await prisma.plan.findFirst({ orderBy: { monthlyPriceCents: 'asc' } }));
      if (!fallbackPlan) throw new NotFoundError('Plan');
      sub = await prisma.subscription.create({
        data: {
          organizationId: org.id,
          planId: fallbackPlan.id,
          provider: 'MANUAL',
          status: input.status ?? 'ACTIVE',
          creditsRemaining: nextCredits ?? fallbackPlan.monthlyAiCredits,
          currentPeriodEnd: nextPeriodEnd,
        },
        include: { plan: true },
      });
    }

    if (input.status === 'ACTIVE' && org.status === 'TRIAL') {
      await prisma.organization.update({
        where: { id: org.id },
        data: { status: 'ACTIVE' },
      });
    }

    await prisma.auditLog.create({
      data: {
        organizationId: org.id,
        userId: req.auth!.userId,
        action: 'TENANT_SUBSCRIPTION_UPDATED',
        resource: 'Subscription',
        resourceId: sub.id,
        details: input,
      },
    });

    res.json({ success: true, data: sub });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 3. USERS & RBAC CONTROL
// ============================================================================

adminRouter.get('/users', requireAdminPermission('admin:users:read'), async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';

    const { args, meta } = paging(req.query, 150);
    const where: Prisma.UserWhereInput = {
      ...(filter === 'admins' ? { isPlatformAdmin: true, deletedAt: null } : {}),
      ...(filter === 'disabled' ? { deletedAt: { not: null } } : {}),
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { fullName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const total = await prisma.user.count({ where });
    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        fullName: true,
        isPlatformAdmin: true,
        adminPermissions: true,
        emailVerified: true,
        twoFactorEnabledAt: true,
        lastLoginAt: true,
        deletedAt: true,
        createdAt: true,
        memberships: {
          include: {
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
                status: true,
                subscription: { select: { status: true, plan: { select: { name: true, code: true } } } },
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...args,
    });

    res.json({ success: true, data: users, meta: meta(total) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/users', requireAdminPermission('admin:users:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        fullName: z.string().trim().min(2, 'Full name is required').max(100),
        email: z.string().trim().email('Enter a valid email address').toLowerCase(),
        password: z
          .string()
          .min(8, 'Password must be at least 8 characters')
          .max(128, 'Password is too long'),
        isPlatformAdmin: z.boolean().default(true),
        adminPermissions: z.array(z.string().min(1)).default([]),
      })
      .parse(req.body);
    const problem = passwordProblem(input.password, input.email);
    if (problem) throw new ValidationError(problem);

    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw new ConflictError('A user with this email already exists');
    }

    const perms = input.isPlatformAdmin ? Array.from(new Set(input.adminPermissions)) : [];
    const actorPermissions = req.auth!.adminPermissions;
    const unknown = perms.filter((p) => !GRANTABLE_ADMIN_PERMISSIONS.has(p));
    if (unknown.length > 0) {
      throw new AppError(400, 'UNKNOWN_ADMIN_PERMISSION', `Unknown admin permissions: ${unknown.join(', ')}`);
    }
    const notHeld = perms.filter((p) => !adminCovers(actorPermissions, p));
    if (notHeld.length > 0) {
      throw new AppError(
        403,
        'ADMIN_PERMISSION_NOT_HELD',
        `You cannot grant permissions you do not hold: ${notHeld.join(', ')}`
      );
    }

    const passwordHash = await hashPassword(input.password);

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          fullName: input.fullName,
          passwordHash,
          isPlatformAdmin: input.isPlatformAdmin,
          adminPermissions: perms,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          isPlatformAdmin: true,
          adminPermissions: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_USER_CREATED',
          resource: 'User',
          resourceId: user.id,
          details: {
            email: user.email,
            isPlatformAdmin: user.isPlatformAdmin,
            adminPermissions: perms,
          },
        },
      });

      return user;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/users/:id', requireAdminPermission('admin:users:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        isPlatformAdmin: true,
        adminPermissions: true,
        emailVerified: true,
        twoFactorEnabledAt: true,
        lastLoginAt: true,
        deletedAt: true,
        createdAt: true,
        memberships: {
          include: {
            organization: {
              include: {
                workspaces: { where: { deletedAt: null }, select: { id: true, name: true, timezone: true } },
                subscription: {
                  omit: subscriptionBillingOmit(req),
                  include: { plan: { select: { name: true, code: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!user) throw new NotFoundError('User');

    // A user's audit trail is security data (admin:security:read), like the organization audit log.
    const [auditLogs, activeSessionCount] = await Promise.all([
      adminCan(req, 'admin:security:read')
        ? prisma.auditLog.findMany({
            where: { userId: id },
            orderBy: { createdAt: 'desc' },
            take: 40,
          })
        : [],
      prisma.refreshToken.count({
        where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);

    res.json({
      success: true,
      data: {
        ...user,
        activeSessionCount,
        recentActivity: auditLogs,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/users/:id/revoke-sessions',
  requireAdminPermission('admin:users:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const targetId = String(req.params.id);
      const user = await prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true, email: true, isPlatformAdmin: true, adminPermissions: true },
      });
      if (!user) throw new NotFoundError('User');
      assertCanManageUser(req.auth!.adminPermissions, user);

      const revoked = await prisma.refreshToken.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await prisma.user.update({ where: { id: targetId }, data: { sessionsRevokedAt: new Date() } });

      await prisma.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_USER_SESSIONS_REVOKED',
          resource: 'User',
          resourceId: targetId,
          details: { targetEmail: user.email, revokedCount: revoked.count },
        },
      });

      res.json({ success: true, data: { revokedCount: revoked.count } });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/users/:id/recover',
  requireAdminPermission('admin:users:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const targetId = String(req.params.id);
      const user = await prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true, email: true, isPlatformAdmin: true, adminPermissions: true, deletedAt: true },
      });
      if (!user) throw new NotFoundError('User');
      assertCanManageUser(req.auth!.adminPermissions, user);
      if (user.deletedAt) throw new ConflictError('This account is disabled. Enable it first.');

      await prisma.refreshToken.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // "Sessions revoked" must also kill live access tokens, not only refresh tokens.
      await prisma.user.update({ where: { id: targetId }, data: { sessionsRevokedAt: new Date() } });
      const { delivered } = await sendPasswordReset(user);

      await prisma.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_USER_RECOVERY_TRIGGERED',
          resource: 'User',
          resourceId: targetId,
          details: { targetEmail: user.email, resetEmailSent: delivered },
        },
      });

      res.json({
        success: true,
        data: {
          initiated: true,
          resetEmailSent: delivered,
          message: delivered
            ? `Signed ${user.email} out everywhere and sent a password reset link.`
            : `Signed ${user.email} out everywhere, but the reset email could not be sent. Check the email settings.`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/** For someone who lost both their phone and their recovery codes. They still need their password. */
adminRouter.post(
  '/users/:id/two-factor/reset',
  requireAdminPermission('admin:users:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { reason } = z.object({ reason: z.string().trim().min(4).max(500) }).parse(req.body);
      const user = await prisma.user.findUnique({
        where: { id: String(req.params.id) },
        select: { id: true, email: true, isPlatformAdmin: true, adminPermissions: true, twoFactorEnabledAt: true },
      });
      if (!user) throw new NotFoundError('User');
      assertCanManageUser(req.auth!.adminPermissions, user);
      if (user.id === req.auth!.userId) throw new ConflictError('Turn it off in your own account settings.');
      if (!user.twoFactorEnabledAt) throw new ConflictError('Two-step sign-in is already off for this person.');
      const now = new Date();
      await prisma.$transaction([
        prisma.user.update({ where: { id: user.id }, data: { ...TWO_FACTOR_OFF, sessionsRevokedAt: now } }),
        prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } }),
        prisma.auditLog.create({
          data: {
            userId: req.auth!.userId,
            action: 'ADMIN_USER_TWO_FACTOR_RESET',
            resource: 'User',
            resourceId: user.id,
            details: { targetEmail: user.email, reason },
          },
        }),
      ]);
      sendSecurityNotice(user, 'Two-step sign-in is off', 'Our support team turned off two-step sign-in for your account.');
      res.json({ success: true, data: { reset: true } });
    } catch (err) {
      next(err);
    }
  }
);

/** Undoes "Close organization". The customer picks a plan again. */
adminRouter.post(
  '/tenants/:id/restore',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const { count } = await prisma.organization.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null, status: 'ACTIVE' },
      });
      if (!count) throw new NotFoundError('Closed organization');
      await prisma.auditLog.create({
        data: {
          organizationId: id,
          userId: req.auth!.userId,
          action: 'ORGANIZATION_RESTORED',
          resource: 'Organization',
          resourceId: id,
        },
      });
      res.json({ success: true, data: { restored: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch('/users/:id', requireAdminPermission('admin:users:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const targetId = String(req.params.id);
    const input = z
      .object({
        fullName: z.string().trim().min(2).max(100).optional(),
        isPlatformAdmin: z.boolean().optional(),
        adminPermissions: z.array(z.string().min(1)).optional(),
        disabled: z.boolean().optional(),
      })
      .parse(req.body);

    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) throw new NotFoundError('User');

    const actorPermissions = req.auth!.adminPermissions;
    if (
      targetId === req.auth!.userId &&
      (input.adminPermissions !== undefined || input.isPlatformAdmin === true)
    ) {
      throw new AppError(403, 'SELF_ESCALATION_BLOCKED', 'You cannot change your own admin permissions');
    }
    const unknown = (input.adminPermissions ?? []).filter((p) => !GRANTABLE_ADMIN_PERMISSIONS.has(p));
    if (unknown.length > 0) {
      throw new AppError(400, 'UNKNOWN_ADMIN_PERMISSION', `Unknown admin permissions: ${unknown.join(', ')}`);
    }
    const notHeld = (input.adminPermissions ?? []).filter((p) => !adminCovers(actorPermissions, p));
    if (notHeld.length > 0) {
      throw new AppError(403, 'ADMIN_PERMISSION_NOT_HELD', `You cannot grant permissions you do not hold: ${notHeld.join(', ')}`);
    }
    if (targetId !== req.auth!.userId) {
      assertCanManageUser(actorPermissions, existing);
    }
    // Non-admins hold no admin permissions, so nothing dormant can be activated by a later promotion.
    const promoting = !existing.isPlatformAdmin && input.isPlatformAdmin === true;
    if (!existing.isPlatformAdmin && !promoting && input.adminPermissions !== undefined) {
      throw new AppError(
        400,
        'ADMIN_PERMISSIONS_REQUIRE_ADMIN',
        'Admin permissions can only be set on platform admins (or in the same request that promotes the user)'
      );
    }

    if (targetId === req.auth!.userId) {
      if (input.isPlatformAdmin === false) {
        throw new AppError(400, 'SELF_DEMOTION_BLOCKED', 'You cannot remove your own Super Admin access');
      }
      if (input.disabled === true) {
        throw new AppError(400, 'SELF_DISABLE_BLOCKED', 'You cannot disable your own account');
      }
    }

    // Protect the final active Super Admin account from accidental removal or suspension
    const removingAdminPrivilege =
      existing.isPlatformAdmin &&
      (input.isPlatformAdmin === false || input.disabled === true);
    if (removingAdminPrivilege) {
      const otherActiveAdmins = await prisma.user.count({
        where: { isPlatformAdmin: true, deletedAt: null, id: { not: targetId } },
      });
      if (otherActiveAdmins === 0) {
        throw new AppError(
          400,
          'LAST_SUPER_ADMIN_PROTECTED',
          'Cannot demote or disable the final active Super Admin account'
        );
      }
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data: {
        ...(input.fullName ? { fullName: input.fullName } : {}),
        ...(typeof input.isPlatformAdmin === 'boolean'
          ? { isPlatformAdmin: input.isPlatformAdmin }
          : {}),
        ...(input.adminPermissions ? { adminPermissions: input.adminPermissions } : {}),
        // Promotion starts from exactly what this (checked) request grants, never stored values.
        ...(promoting ? { adminPermissions: input.adminPermissions ?? [] } : {}),
        ...(input.isPlatformAdmin === false ? { adminPermissions: [] } : {}),
        ...(typeof input.disabled === 'boolean'
          ? { deletedAt: input.disabled ? new Date() : null }
          : {}),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        isPlatformAdmin: true,
        adminPermissions: true,
        deletedAt: true,
        lastLoginAt: true,
      },
    });

    if (input.disabled === true) {
      await prisma.$transaction(async (tx) => {
        await tx.teamInvitation.updateMany({
          where: { invitedById: targetId, status: 'PENDING' },
          data: { status: 'REVOKED' },
        });
        await tx.aPIKey.updateMany({
          where: { createdByUserId: targetId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      });
    }

    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'ADMIN_USER_UPDATED',
        resource: 'User',
        resourceId: targetId,
        details: input,
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete(
  '/users/:id',
  requireAdminPermission('admin:users:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const targetId = String(req.params.id);
      if (targetId === req.auth!.userId) {
        throw new ConflictError('You cannot permanently delete your own admin account.');
      }

      const target = await prisma.user.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          email: true,
          fullName: true,
          isPlatformAdmin: true,
          adminPermissions: true,
        },
      });
      if (!target) throw new NotFoundError('User');
      // Also keeps the last full admin: only another full admin gets past this.
      assertCanManageUser(req.auth!.adminPermissions, target);

      // Check if user authored Studio experience records (non-cascading FKs)
      const [expVersions, mediaAssets, announcements] = await Promise.all([
        prisma.experienceConfigVersion.count({ where: { createdById: targetId } }),
        prisma.experienceMediaAsset.count({ where: { createdById: targetId } }),
        prisma.platformAnnouncement.count({ where: { createdById: targetId } }),
      ]);
      if (expVersions + mediaAssets + announcements > 0) {
        throw new ConflictError(
          'This admin authored Studio releases or announcements. Disable the account instead of permanently deleting it.'
        );
      }

      await prisma.$transaction(async (tx) => {
        // Same lock as withOrgOwnershipLock, for every business this person owns
        await tx.$queryRaw`
          SELECT o.id FROM "Organization" o
          JOIN "OrganizationMember" m ON m."organizationId" = o.id
          WHERE m."userId" = ${targetId}::uuid AND m.role = 'ORG_OWNER'
          ORDER BY o.id FOR UPDATE OF o`;
        const ownedAlone = await tx.organization.findMany({
          where: {
            deletedAt: null,
            AND: [
              { members: { some: { userId: targetId, role: 'ORG_OWNER' } } },
              { members: { none: { userId: { not: targetId }, role: 'ORG_OWNER' } } },
            ],
          },
          select: { name: true },
        });
        if (ownedAlone.length > 0) {
          throw new ConflictError(
            `This person is the only owner of ${ownedAlone.map((o) => o.name).join(', ')}. Delete the organization or give it another owner first.`
          );
        }
        await tx.refreshToken.deleteMany({ where: { userId: targetId } });
        await tx.organizationMember.deleteMany({ where: { userId: targetId } });
        await tx.user.delete({ where: { id: targetId } });
        await tx.auditLog.create({
          data: {
            userId: req.auth!.userId,
            action: 'ADMIN_USER_DELETED',
            resource: 'User',
            resourceId: targetId,
            details: { email: target.email, fullName: target.fullName, isPlatformAdmin: target.isPlatformAdmin },
          },
        });
      });

      res.json({
        success: true,
        data: { deleted: true, userId: targetId, email: target.email },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post('/users/:id/memberships', requireAdminPermission('admin:users:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = String(req.params.id);
    const input = z
      .object({
        organizationId: z.string().uuid(),
        role: z.enum(ORG_ROLES),
      })
      .parse(req.body);

    const [user, org] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, isPlatformAdmin: true } }),
      prisma.organization.findFirst({
        where: { id: input.organizationId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    if (!user) throw new NotFoundError('User');
    if (!org) throw new NotFoundError('Organization');
    // Admins reach tenant data only via time-limited, audited impersonation, never standing membership.
    if (userId === req.auth!.userId || user.isPlatformAdmin) {
      throw new AppError(
        403,
        'ADMIN_TENANT_MEMBERSHIP_BLOCKED',
        'Platform admins cannot be granted tenant membership from the admin console; use support impersonation'
      );
    }
    // Any account an admin controls (e.g. a self-registered one) could otherwise be given standing
    // access to customer data. The console never adds members (customers invite; new tenants get
    // their customer owner via POST /tenants). It may only keep or lower an existing member's role.
    // There is deliberately no "empty org" bootstrap: it could be reached by emptying an org first.
    const membership = await withOrgOwnershipLock(input.organizationId, async (tx) => {
      const current = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: input.organizationId, userId } },
        select: { id: true, role: true },
      });
      if (!current) {
        throw new AppError(
          403,
          'ADMIN_MEMBERSHIP_GRANT_BLOCKED',
          'Members are added by the organization owners through invitations; use support impersonation for access'
        );
      }
      if (roleRank(input.role) < roleRank(current.role)) {
        throw new AppError(403, 'ADMIN_ROLE_ESCALATION_BLOCKED', 'The admin console cannot raise a member role');
      }
      if (input.role !== 'ORG_OWNER') {
        await assertOwnerWouldRemain(tx, input.organizationId, current.role, () =>
          new AppError(400, 'LAST_ORG_OWNER_PROTECTED', 'Cannot demote the last organization owner')
        );
      }
      const next = await tx.organizationMember.update({
        where: { id: current.id },
        data: { role: input.role },
        include: { organization: { select: { id: true, name: true, slug: true } } },
      });
      await revokeStaleMemberInvitations(tx, {
        organizationId: input.organizationId,
        userId,
        newRole: input.role,
      });
      await revokeIneligibleMemberApiKeys(tx, {
        organizationId: input.organizationId,
        userId,
        newRole: input.role,
        actorUserId: req.auth!.userId,
        reason: 'ADMIN_MEMBER_ROLE_DOWNGRADED',
      });
      return next;
    });

    await prisma.auditLog.create({
      data: {
        organizationId: input.organizationId,
        userId: req.auth!.userId,
        action: 'ADMIN_MEMBERSHIP_UPDATED',
        resource: 'OrganizationMember',
        resourceId: membership.id,
        details: { targetUserId: userId, role: input.role },
      },
    });

    res.status(201).json({ success: true, data: membership });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/users/:id/memberships/:orgId', requireAdminPermission('admin:users:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = String(req.params.id);
    const organizationId = String(req.params.orgId);

    await withOrgOwnershipLock(organizationId, async (tx) => {
      const target = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { role: true },
      });
      if (target) {
        await assertOwnerWouldRemain(tx, organizationId, target.role, () =>
          new AppError(400, 'LAST_ORG_OWNER_PROTECTED', 'Cannot remove the last organization owner')
        );
      }
      await tx.organizationMember.deleteMany({ where: { userId, organizationId } });
      await revokeStaleMemberInvitations(tx, {
        organizationId,
        userId,
        newRole: null,
      });
      await revokeIneligibleMemberApiKeys(tx, {
        organizationId,
        userId,
        newRole: null,
        actorUserId: req.auth!.userId,
        reason: 'ADMIN_MEMBER_REMOVED',
      });
    });

    await prisma.auditLog.create({
      data: {
        organizationId,
        userId: req.auth!.userId,
        action: 'ADMIN_MEMBERSHIP_REMOVED',
        resource: 'OrganizationMember',
        details: { targetUserId: userId, organizationId },
      },
    });

    res.json({ success: true, data: { removed: true } });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 4. PLANS & QUOTAS
// ============================================================================

adminRouter.get('/plans', requireAdminPermission('admin:billing:read'), async (_req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      include: { _count: { select: { subscriptions: true } } },
      orderBy: { monthlyPriceCents: 'asc' },
    });
    res.json({ success: true, data: plans });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/plans', requireAdminPermission('admin:billing:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        code: z.string().trim().min(2).max(40),
        name: z.string().trim().min(2).max(80),
        description: z.string().optional(),
        monthlyPriceCents: z.coerce.number().int().min(0),
        yearlyPriceCents: z.coerce.number().int().min(0),
        currency: z.enum(['USD', 'INR']).default('USD'),
        maxUsers: z.coerce.number().int().min(1).default(10),
        maxWorkspaces: z.coerce.number().int().min(1).default(3),
        maxAgents: z.coerce.number().int().min(1).default(5),
        maxActiveWorkflows: z.coerce.number().int().min(1).default(20),
        monthlyExecutions: z.coerce.number().int().min(100).default(5000),
        monthlyAiCredits: z.coerce.number().int().min(100).default(5000),
        isActive: z.boolean().default(true),
        features: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(req.body);

    const plan = await prisma.plan.create({
      data: { ...input, features: input.features as Prisma.InputJsonValue },
    });

    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'ADMIN_PLAN_CREATED',
        resource: 'Plan',
        resourceId: plan.id,
        details: { code: plan.code, name: plan.name },
      },
    });

    res.status(201).json({ success: true, data: plan });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/plans/:id', requireAdminPermission('admin:billing:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().nullable().optional(),
        monthlyPriceCents: z.coerce.number().int().min(0).optional(),
        yearlyPriceCents: z.coerce.number().int().min(0).optional(),
        maxUsers: z.coerce.number().int().min(1).optional(),
        maxWorkspaces: z.coerce.number().int().min(1).optional(),
        maxAgents: z.coerce.number().int().min(1).optional(),
        maxActiveWorkflows: z.coerce.number().int().min(1).optional(),
        monthlyExecutions: z.coerce.number().int().min(100).optional(),
        monthlyAiCredits: z.coerce.number().int().min(100).optional(),
        isActive: z.boolean().optional(),
        features: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);

    const existing = await prisma.plan.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('Plan');

    const { features, ...rest } = input;
    const plan = await prisma.plan.update({
      where: { id: existing.id },
      data: {
        ...rest,
        ...(features !== undefined ? { features: features as Prisma.InputJsonValue } : {}),
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'ADMIN_PLAN_UPDATED',
        resource: 'Plan',
        resourceId: plan.id,
        details: input as Prisma.InputJsonValue,
      },
    });

    res.json({ success: true, data: plan });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 5. PLATFORM AI PROVIDERS (INCLUDING OMNIROUTE) & USAGE
// ============================================================================

adminRouter.get('/ai/providers', requireAdminPermission('admin:ai:read'), async (_req, res, next) => {
  try {
    const [providers, orgs] = await Promise.all([
      prisma.aIProvider.findMany({
        include: { models: { orderBy: { displayName: 'asc' } } },
        orderBy: [{ organizationId: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
      }),
      prisma.organization.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true },
      }),
    ]);

    const orgNameMap = new Map(orgs.map((o) => [o.id, o.name]));
    res.json({
      success: true,
      data: providers.map((p) => ({
        ...sanitizeAdminProvider(p),
        organizationName: p.organizationId ? orgNameMap.get(p.organizationId) ?? 'Unknown' : 'Platform Global',
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/ai/providers', requireAdminPermission('admin:ai:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().trim().min(2).max(80),
        type: z.enum(PROVIDER_TYPES),
        apiKey: z.string().trim().min(4).optional().or(z.literal('')),
        baseUrl: z.string().trim().url().optional().or(z.literal('')),
        defaultModelKey: z.string().trim().optional(),
        fallbackModelKey: z.string().trim().optional(),
        timeoutMs: z.coerce.number().int().min(2000).max(120000).default(30000),
        maxTokensLimit: z.coerce.number().int().min(128).max(32000).default(4096),
        defaultTemperature: z.coerce.number().min(0).max(2).default(0.3),
        isDefault: z.boolean().default(false),
        isEnabled: z.boolean().default(true),
      })
      .parse(req.body);

    const encryptedApiKey = input.apiKey ? encryptSecret(input.apiKey, env.ENCRYPTION_KEY) : null;

    if (input.baseUrl) {
      await assertSafeExternalUrl(input.baseUrl, { allowPrivate: allowsPrivateNetworkFor(input.type) });
    }

    const clearDefault = prisma.aIProvider.updateMany({
      where: { organizationId: null },
      data: { isDefault: false },
    });
    const create = prisma.aIProvider.create({
      data: {
        organizationId: null,
        name: input.name,
        type: input.type,
        encryptedApiKey,
        baseUrl: input.baseUrl || null,
        defaultModelKey: input.defaultModelKey || null,
        fallbackModelKey: input.fallbackModelKey || null,
        timeoutMs: input.timeoutMs,
        maxTokensLimit: input.maxTokensLimit,
        defaultTemperature: input.defaultTemperature,
        isDefault: input.isDefault,
        isEnabled: input.isEnabled,
        status: 'AWAITING_CREDENTIALS',
      },
      include: { models: true },
    });
    // Together, so a failed save never leaves the platform without a default
    const provider = input.isDefault
      ? (await prisma.$transaction([clearDefault, create]))[1]
      : await create;

    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'ADMIN_AI_PROVIDER_CREATED',
        resource: 'AIProvider',
        resourceId: provider.id,
        details: { name: provider.name, type: provider.type, baseUrl: provider.baseUrl },
      },
    });

    res.status(201).json({ success: true, data: sanitizeAdminProvider(provider) });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/ai/providers/:id', requireAdminPermission('admin:ai:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        apiKey: z.string().trim().min(4).optional().or(z.literal('')),
        baseUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
        defaultModelKey: z.string().trim().nullable().optional(),
        fallbackModelKey: z.string().trim().nullable().optional(),
        timeoutMs: z.coerce.number().int().min(2000).max(120000).optional(),
        maxTokensLimit: z.coerce.number().int().min(128).max(32000).optional(),
        defaultTemperature: z.coerce.number().min(0).max(2).optional(),
        isDefault: z.boolean().optional(),
        isEnabled: z.boolean().optional(),
      })
      .parse(req.body);

    const existing = await prisma.aIProvider.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('AIProvider');
    if (input.baseUrl) {
      await assertSafeExternalUrl(input.baseUrl, { allowPrivate: allowsPrivateNetworkFor(existing.type) });
    }

    const clearDefault = prisma.aIProvider.updateMany({
      where: { organizationId: existing.organizationId },
      data: { isDefault: false },
    });
    const update = prisma.aIProvider.update({
      where: { id: existing.id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.apiKey ? { encryptedApiKey: encryptSecret(input.apiKey, env.ENCRYPTION_KEY) } : {}),
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl || null } : {}),
        ...(input.defaultModelKey !== undefined
          ? { defaultModelKey: input.defaultModelKey || null }
          : {}),
        ...(input.fallbackModelKey !== undefined
          ? { fallbackModelKey: input.fallbackModelKey || null }
          : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.maxTokensLimit !== undefined ? { maxTokensLimit: input.maxTokensLimit } : {}),
        ...(input.defaultTemperature !== undefined
          ? { defaultTemperature: input.defaultTemperature }
          : {}),
        ...(typeof input.isDefault === 'boolean' ? { isDefault: input.isDefault } : {}),
        ...(typeof input.isEnabled === 'boolean' ? { isEnabled: input.isEnabled } : {}),
      },
      include: { models: true },
    });
    const updated = input.isDefault
      ? (await prisma.$transaction([clearDefault, update]))[1]
      : await update;

    const { apiKey, ...auditedFields } = input;
    await prisma.auditLog.create({
      data: {
        organizationId: existing.organizationId,
        userId: req.auth!.userId,
        action: 'ADMIN_AI_PROVIDER_UPDATED',
        resource: 'AIProvider',
        resourceId: existing.id,
        details: { ...auditedFields, apiKeyRotated: Boolean(apiKey) },
      },
    });

    res.json({ success: true, data: sanitizeAdminProvider(updated) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/ai/providers/:id/test', requireAdminPermission('admin:ai:manage'), async (req, res, next) => {
  try {
    const provider = await prisma.aIProvider.findUnique({ where: { id: String(req.params.id) } });
    if (!provider) throw new NotFoundError('AIProvider');

    const apiKey = provider.encryptedApiKey
      ? decryptSecret(provider.encryptedApiKey, env.ENCRYPTION_KEY)
      : provider.type === 'OPENAI'
        ? process.env.OPENAI_API_KEY
        : provider.type === 'GEMINI'
          ? process.env.GEMINI_API_KEY
          : provider.type === 'ANTHROPIC'
            ? process.env.ANTHROPIC_API_KEY
            : undefined;

    const result = await getAIEngine().testProvider({
      providerType: provider.type as ProviderKind,
      apiKey,
      baseUrl: provider.baseUrl || (provider.type === 'OLLAMA' ? process.env.OLLAMA_BASE_URL : null),
      modelKey: provider.defaultModelKey || DEFAULT_MODELS[provider.type],
      timeoutMs: provider.timeoutMs,
      temperature: provider.defaultTemperature,
      maxOutputTokens: provider.maxTokensLimit,
    });

    await prisma.aIProvider.update({
      where: { id: provider.id },
      data: {
        status: result.ok ? 'CONNECTED' : 'ERROR',
        lastTestedAt: new Date(),
        lastError: result.ok ? null : (result.error ?? 'Connection test failed'),
      },
    });

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/ai/providers/:id', requireAdminPermission('admin:ai:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const existing = await prisma.aIProvider.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('AIProvider');

    await prisma.aIProvider.delete({ where: { id: existing.id } });

    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'ADMIN_AI_PROVIDER_DELETED',
        resource: 'AIProvider',
        resourceId: existing.id,
        details: { name: existing.name, type: existing.type },
      },
    });

    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/ai/usage', requireAdminPermission('admin:ai:read'), async (_req, res, next) => {
  try {
    const [totals, byModel, byOrg, orgs] = await Promise.all([
      prisma.aIUsageRecord.aggregate({
        _count: { id: true },
        _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
      }),
      prisma.aIUsageRecord.groupBy({
        by: ['providerType', 'modelKey'],
        _count: { id: true },
        _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
        orderBy: { _count: { id: 'desc' } },
        take: 15,
      }),
      prisma.aIUsageRecord.groupBy({
        by: ['organizationId'],
        _count: { id: true },
        _sum: { estimatedCostUsd: true, inputTokens: true, outputTokens: true },
        orderBy: { _sum: { estimatedCostUsd: 'desc' } },
        take: 15,
      }),
      prisma.organization.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true },
      }),
    ]);

    const orgNames = new Map(orgs.map((o) => [o.id, o.name]));
    res.json({
      success: true,
      data: {
        totals: {
          requests: totals._count.id,
          inputTokens: totals._sum.inputTokens ?? 0,
          outputTokens: totals._sum.outputTokens ?? 0,
          estimatedCostUsd: Number((totals._sum.estimatedCostUsd ?? 0).toFixed(4)),
        },
        byModel: byModel.map((m) => ({
          providerType: m.providerType,
          modelKey: m.modelKey,
          requests: m._count.id,
          tokens: (m._sum.inputTokens ?? 0) + (m._sum.outputTokens ?? 0),
          estimatedCostUsd: Number((m._sum.estimatedCostUsd ?? 0).toFixed(4)),
        })),
        byTenant: byOrg.map((o) => ({
          organizationId: o.organizationId,
          organizationName: orgNames.get(o.organizationId) ?? 'Unknown',
          requests: o._count.id,
          tokens: (o._sum.inputTokens ?? 0) + (o._sum.outputTokens ?? 0),
          estimatedCostUsd: Number((o._sum.estimatedCostUsd ?? 0).toFixed(4)),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 6. FEATURE FLAGS (GLOBAL & PER-TENANT OVERRIDES)
// ============================================================================

adminRouter.get('/feature-flags', requireAdminPermission('admin:settings:manage'), async (_req, res, next) => {
  try {
    const flags = await prisma.featureFlag.findMany({
      include: { organization: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ organizationId: 'asc' }, { key: 'asc' }],
    });
    res.json({ success: true, data: flags });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/feature-flags', requireAdminPermission('admin:settings:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        key: z.string().trim().min(2).max(80),
        enabled: z.boolean(),
        description: z.string().optional(),
        organizationId: z.string().uuid().nullable().optional(),
        rolloutPercent: z.coerce.number().int().min(0).max(100).optional(),
        allowedPlanCodes: z.array(z.string().trim().min(1)).optional(),
      })
      .parse(req.body);

    const orgId = input.organizationId ?? null;
    const existing = await prisma.featureFlag.findFirst({
      where: { organizationId: orgId, key: input.key },
    });
    const flag = existing
      ? await prisma.featureFlag.update({
          where: { id: existing.id },
          data: {
            enabled: input.enabled,
            description: input.description,
            ...(input.rolloutPercent !== undefined ? { rolloutPercent: input.rolloutPercent } : {}),
            ...(input.allowedPlanCodes !== undefined ? { allowedPlanCodes: input.allowedPlanCodes } : {}),
          },
          include: { organization: { select: { id: true, name: true, slug: true } } },
        })
      : await prisma.featureFlag.create({
          data: {
            organizationId: orgId,
            key: input.key,
            enabled: input.enabled,
            description: input.description,
            rolloutPercent: input.rolloutPercent ?? 100,
            allowedPlanCodes: input.allowedPlanCodes ?? [],
          },
          include: { organization: { select: { id: true, name: true, slug: true } } },
        });

    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'ADMIN_FEATURE_FLAG_SET',
        resource: 'FeatureFlag',
        resourceId: flag.id,
        details: { key: flag.key, enabled: flag.enabled, organizationId: orgId },
      },
    });

    res.json({ success: true, data: flag });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/feature-flags/:id', requireAdminPermission('admin:settings:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        enabled: z.boolean().optional(),
        description: z.string().nullable().optional(),
        rolloutPercent: z.coerce.number().int().min(0).max(100).optional(),
        allowedPlanCodes: z.array(z.string().trim().min(1)).optional(),
      })
      .parse(req.body);

    const existing = await prisma.featureFlag.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('FeatureFlag');

    const updated = await prisma.featureFlag.update({
      where: { id: existing.id },
      data: input,
      include: { organization: { select: { id: true, name: true, slug: true } } },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: updated.organizationId,
        userId: req.auth!.userId,
        action: 'ADMIN_FEATURE_FLAG_UPDATED',
        resource: 'FeatureFlag',
        resourceId: updated.id,
        details: { key: updated.key, ...input },
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/feature-flags/:id', requireAdminPermission('admin:settings:manage'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const existing = await prisma.featureFlag.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('FeatureFlag');

    await prisma.featureFlag.delete({ where: { id: existing.id } });

    await prisma.auditLog.create({
      data: {
        organizationId: existing.organizationId,
        userId: req.auth!.userId,
        action: 'ADMIN_FEATURE_FLAG_DELETED',
        resource: 'FeatureFlag',
        resourceId: existing.id,
        details: { key: existing.key },
      },
    });

    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 7. AUDIT LOGS
// ============================================================================

adminRouter.get('/audit-logs', requireAdminPermission('admin:security:read'), async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const organizationId =
      typeof req.query.organizationId === 'string' ? req.query.organizationId.trim() : '';
    const { args, meta } = paging(req.query, 100);
    const where: Prisma.AuditLogWhereInput = {
      ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      ...(organizationId ? { organizationId } : {}),
      ...(search
        ? {
            OR: [
              { action: { contains: search, mode: 'insensitive' } },
              { resource: { contains: search, mode: 'insensitive' } },
              { user: { email: { contains: search, mode: 'insensitive' } } },
              { organization: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const total = await prisma.auditLog.count({ where });
    const logs = await prisma.auditLog.findMany({
      where,
      include: {
        user: { select: { email: true, fullName: true } },
        organization: { select: { id: true, name: true, slug: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...args,
    });
    res.json({ success: true, data: logs, meta: meta(total) });
  } catch (err) {
    next(err);
  }
});

adminRouter.use(adminOperationsRouter);
adminRouter.use(adminGovernanceRouter);
adminRouter.use('/services', adminServicesRouter);
adminRouter.use(adminStudioRouter);
adminRouter.use('/telephony', adminTelephonyRouter);
