import { Router } from 'express';
import { z } from 'zod';
import {
  AgentStatus,
  IntegrationProvider,
  ConnectionStatus,
  OrgStatus,
  SubscriptionStatus,
  prisma,
  type Prisma,
} from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { requireAdminPermission, type AuthenticatedRequest } from '../../middleware/auth.js';
import { isValidIanaTimeZone } from '../../lib/timezone.js';
import {
  enqueueWorkflowExecutionJob,
  getBullMQQueueMetrics,
  getWorkflowQueue,
} from '../../workers/queues.js';
import { cancelWorkflowRun, executeWorkflowRun } from '../workflows/engine.js';
import { applyLedgeredCreditChange } from '../../lib/credit-ledger.js';
import { estimatedMrr, paging, subscriptionBillingOmit } from './admin-access.js';
import { enumFilter } from '../../lib/enum-filter.js';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';

export const adminOperationsRouter = Router();

// ============================================================================
// 1. ORGANIZATIONS DIRECTORY, 9-TAB DETAIL & INTERNAL ADMIN NOTES
// ============================================================================

adminOperationsRouter.get(
  '/organizations',
  requireAdminPermission('admin:orgs:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const closed = req.query.status === 'CLOSED';
      const status = closed ? undefined : enumFilter('status', OrgStatus, req.query.status);
      const planCode = typeof req.query.planCode === 'string' ? req.query.planCode.trim() : '';
      const createdAfter =
        typeof req.query.createdAfter === 'string' && req.query.createdAfter
          ? new Date(req.query.createdAfter)
          : null;
      const createdBefore =
        typeof req.query.createdBefore === 'string' && req.query.createdBefore
          ? new Date(req.query.createdBefore)
          : null;
      const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
      const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

      const where: Prisma.OrganizationWhereInput = {
        deletedAt: closed ? { not: null } : null,
        ...(status ? { status } : {}),
        ...(planCode && planCode !== 'ALL' ? { subscription: { plan: { code: planCode } } } : {}),
        ...(createdAfter || createdBefore
          ? {
              createdAt: {
                ...(createdAfter && !Number.isNaN(createdAfter.getTime()) ? { gte: createdAfter } : {}),
                ...(createdBefore && !Number.isNaN(createdBefore.getTime()) ? { lte: createdBefore } : {}),
              },
            }
          : {}),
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

      const orderBy: Prisma.OrganizationOrderByWithRelationInput =
        sortBy === 'name'
          ? { name: sortDir }
          : sortBy === 'status'
            ? { status: sortDir }
            : { createdAt: sortDir };

      const [orgs, total] = await Promise.all([
        prisma.organization.findMany({
          where,
          include: {
            subscription: {
              omit: subscriptionBillingOmit(req),
              include: { plan: { select: { id: true, code: true, name: true, monthlyPriceCents: true } } },
            },
            members: {
              where: { role: 'ORG_OWNER' },
              take: 1,
              include: { user: { select: { id: true, email: true, fullName: true } } },
            },
            _count: {
              select: {
                members: true,
                workspaces: true,
              },
            },
          },
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.organization.count({ where }),
      ]);

      res.json({
        success: true,
        data: orgs,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.get(
  '/organizations/:id',
  requireAdminPermission('admin:orgs:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      // admin:orgs:read covers the organization profile only. Each sensitive block needs the same
      // permission as its dedicated admin page; without it the block is not even queried.
      const can = (p: AdminPermission) =>
        hasAdminPermission(req.auth!.isPlatformAdmin, req.auth!.adminPermissions, p);
      const access = {
        billing: can('admin:billing:read'),
        aiUsage: can('admin:ai:read'),
        integrations: can('admin:integrations:read'),
        security: can('admin:security:read'),
        users: can('admin:users:read'),
        support: can('admin:support:read'),
      };
      const none = <T,>(): Promise<T[]> => Promise.resolve([]);
      const org = await prisma.organization.findFirst({
        where: { id, deletedAt: null },
        include: {
          subscription: { omit: subscriptionBillingOmit(req), include: { plan: true } },
          workspaces: {
            where: { deletedAt: null },
            include: {
              _count: {
                select: { leads: true, contacts: true, agents: true, workflows: true, integrations: true },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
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
          },
          featureFlags: true,
          adminNotes: {
            include: { author: { select: { id: true, email: true, fullName: true } } },
            orderBy: { createdAt: 'desc' },
            take: 50,
          },
          _count: {
            select: {
              members: true,
              workspaces: true,
              apiKeys: access.security, // API keys are security data
              featureFlags: true,
            },
          },
        },
      });
      if (!org) throw new NotFoundError('Organization');

      const [
        leadsCount,
        conversationsCount,
        agentsCount,
        workflowsCount,
        meetingsCount,
        integrationsCount,
        aiUsageAgg,
        aiUsageRecent,
        invoices,
        payments,
        integrations,
        auditLogs,
        apiKeys,
        creditAdjustments,
        invitations,
        supportTickets,
        webhookFailures,
      ] = await Promise.all([
        prisma.lead.count({ where: { organizationId: id, deletedAt: null } }),
        prisma.conversation.count({ where: { organizationId: id } }),
        prisma.aIAgent.count({ where: { organizationId: id, deletedAt: null } }),
        prisma.workflow.count({ where: { organizationId: id } }),
        prisma.meeting.count({ where: { organizationId: id } }),
        prisma.integration.count({ where: { organizationId: id } }),
        access.aiUsage ? prisma.aIUsageRecord.aggregate({
          where: { organizationId: id },
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        }) : Promise.resolve({ _count: { id: 0 }, _sum: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 } }),
        access.aiUsage ? prisma.aIUsageRecord.findMany({
          where: { organizationId: id },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
        access.billing ? prisma.invoice.findMany({
          where: { organizationId: id },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
        access.billing ? prisma.paymentTransaction.findMany({
          where: { organizationId: id },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
        !access.integrations ? none<never>() : prisma.integration.findMany({
          where: { organizationId: id },
          select: {
            id: true,
            workspaceId: true,
            provider: true,
            displayName: true,
            status: true,
            lastSyncedAt: true,
            lastError: true,
            webhookSecretVersion: true,
            createdAt: true,
            accounts: { select: { accountEmail: true }, take: 1 },
            oauthTokens: {
              select: { expiresAt: true },
              orderBy: { updatedAt: 'desc' },
              take: 1,
            },
          },
          orderBy: { createdAt: 'desc' },
        }),
        access.security ? prisma.auditLog.findMany({
          where: { organizationId: id },
          include: { user: { select: { email: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }) : none<never>(),
        !access.security ? none<never>() : prisma.aPIKey.findMany({
          where: { organizationId: id },
          select: {
            id: true,
            name: true,
            keyPrefix: true,
            scopes: true,
            lastUsedAt: true,
            expiresAt: true,
            revokedAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
        access.aiUsage ? prisma.adminCreditAdjustment.findMany({
          where: { organizationId: id },
          include: { adminUser: { select: { email: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
        access.users ? prisma.teamInvitation.findMany({
          where: { organizationId: id },
          select: { id: true, email: true, role: true, status: true, expiresAt: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }) : none(),
        access.support ? prisma.supportTicket.findMany({
          where: { organizationId: id },
          select: { id: true, subject: true, status: true, severity: true, createdAt: true, updatedAt: true },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
        access.integrations ? prisma.webhookEvent.findMany({
          where: { organizationId: id, OR: [{ verified: false }, { error: { not: null } }] },
          select: { id: true, provider: true, eventType: true, verified: true, error: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }) : none(),
      ]);

      res.json({
        success: true,
        data: {
          ...org,
          access,
          _count: {
            ...org._count,
            leads: leadsCount,
            conversations: conversationsCount,
            aiAgents: agentsCount,
            workflows: workflowsCount,
            meetings: meetingsCount,
            integrations: integrationsCount,
          },
          aiUsage: {
            requests: aiUsageAgg._count.id,
            inputTokens: aiUsageAgg._sum.inputTokens ?? 0,
            outputTokens: aiUsageAgg._sum.outputTokens ?? 0,
            estimatedCostUsd: Number((aiUsageAgg._sum.estimatedCostUsd ?? 0).toFixed(4)),
            recentRecords: aiUsageRecent,
            creditAdjustments,
          },
          billing: { invoices, payments },
          integrations: integrations.map(({ oauthTokens, accounts, ...rest }) => ({
            ...rest,
            accountEmail: accounts[0]?.accountEmail ?? null,
            oauthExpiresAt: oauthTokens[0]?.expiresAt ?? null,
          })),
          invitations,
          supportTickets,
          webhookFailures,
          activity: auditLogs,
          security: {
            apiKeys,
            securityEvents: auditLogs.filter((l) =>
              /ADMIN|AUTH|LOGIN|WEBHOOK|API_KEY|IMPERSONAT|SUSPEND/i.test(l.action)
            ),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/organizations/:id/invitations/:invitationId/revoke',
  requireAdminPermission('admin:users:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = String(req.params.id);
      const invitationId = String(req.params.invitationId);

      const result = await prisma.teamInvitation.updateMany({
        where: { id: invitationId, organizationId, status: 'PENDING' },
        data: { status: 'REVOKED' },
      });
      if (result.count === 0) {
        throw new NotFoundError('Pending team invitation');
      }

      await prisma.auditLog.create({
        data: {
          organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_INVITATION_REVOKED',
          resource: 'TeamInvitation',
          resourceId: invitationId,
          details: { organizationId, invitationId },
        },
      });

      res.json({ success: true, data: { revoked: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/organizations/:id/notes',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = String(req.params.id);
      const { content } = z.object({ content: z.string().trim().min(2).max(2000) }).parse(req.body);

      const org = await prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
      if (!org) throw new NotFoundError('Organization');

      const note = await prisma.tenantAdminNote.create({
        data: { organizationId, authorId: req.auth!.userId, content },
        include: { author: { select: { id: true, email: true, fullName: true } } },
      });

      await prisma.auditLog.create({
        data: {
          organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_ORG_NOTE_ADDED',
          resource: 'TenantAdminNote',
          resourceId: note.id,
          details: { preview: content.slice(0, 120) },
        },
      });

      res.status(201).json({ success: true, data: note });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2. WORKSPACE ADMINISTRATION
// ============================================================================

adminOperationsRouter.get(
  '/workspaces',
  requireAdminPermission('admin:workspaces:read'),
  async (req, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const organizationId =
        typeof req.query.organizationId === 'string' ? req.query.organizationId.trim() : '';
      const timezone = typeof req.query.timezone === 'string' ? req.query.timezone.trim() : '';
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

      const where: Prisma.WorkspaceWhereInput = {
        deletedAt: null,
        organization: { deletedAt: null },
        ...(organizationId ? { organizationId } : {}),
        ...(timezone ? { timezone } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { slug: { contains: search, mode: 'insensitive' } },
                { organization: { name: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      };

      const [workspaces, total] = await Promise.all([
        prisma.workspace.findMany({
          where,
          include: {
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
                status: true,
                subscription: { select: { status: true, creditsRemaining: true } },
                members: {
                  where: { role: 'ORG_OWNER' },
                  take: 1,
                  include: { user: { select: { email: true, fullName: true } } },
                },
                _count: { select: { members: true } },
              },
            },
            _count: {
              select: {
                leads: true,
                contacts: true,
                agents: true,
                workflows: true,
                integrations: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.workspace.count({ where }),
      ]);

      res.json({
        success: true,
        data: workspaces,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.patch(
  '/workspaces/:id',
  requireAdminPermission('admin:workspaces:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const input = z
        .object({
          name: z.string().trim().min(2).max(100).optional(),
          timezone: z.string().trim().optional(),
        })
        .parse(req.body);

      if (input.timezone && !isValidIanaTimeZone(input.timezone)) {
        throw new AppError(400, 'INVALID_TIMEZONE', `Invalid IANA timezone: ${input.timezone}`);
      }

      const existing = await prisma.workspace.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundError('Workspace');

      const updated = await prisma.workspace.update({
        where: { id },
        data: input,
      });

      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_WORKSPACE_UPDATED',
          resource: 'Workspace',
          resourceId: id,
          details: input,
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 3. SUBSCRIPTIONS & BILLING OPERATIONS
// ============================================================================

adminOperationsRouter.get(
  '/subscriptions',
  requireAdminPermission('admin:billing:read'),
  async (req, res, next) => {
    try {
      const status = enumFilter('status', SubscriptionStatus, req.query.status);
      const planCode = typeof req.query.planCode === 'string' ? req.query.planCode.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const { args, meta } = paging(req.query, 150);

      const where: Prisma.SubscriptionWhereInput = {
        ...(status ? { status } : {}),
        ...(planCode && planCode !== 'ALL' ? { plan: { code: planCode } } : {}),
        ...(search
          ? {
              organization: {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { slug: { contains: search, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      };
      const total = await prisma.subscription.count({ where });
      const subs = await prisma.subscription.findMany({
        where,
        include: {
          plan: true,
          organization: { select: { id: true, name: true, slug: true, status: true, billingEmail: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...args,
      });

      res.json({ success: true, data: subs, meta: meta(total) });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.get(
  '/billing',
  requireAdminPermission('admin:billing:read'),
  async (_req, res, next) => {
    try {
      const [transactions, invoices, webhookEvents, mrr, totals, totalInvoices] = await Promise.all([
        prisma.paymentTransaction.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
        prisma.invoice.findMany({
          include: { organization: { select: { id: true, name: true, slug: true } } },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        prisma.billingWebhookEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
        estimatedMrr(),
        prisma.paymentTransaction.groupBy({
          by: ['status', 'currency'],
          _count: { id: true },
          _sum: { amountCents: true },
        }),
        prisma.invoice.count(),
      ]);

      // Different currencies cannot be added up: the summary is in USD, the rest is listed apart.
      const amount = (currency: string, statuses: string[]) =>
        totals
          .filter((t) => t.currency.toUpperCase() === currency && statuses.includes(t.status))
          .reduce((sum, t) => sum + (t._sum.amountCents ?? 0), 0);
      const amountsIn = (currency: string) => ({
        collectedRevenueCents: amount(currency, ['PAID', 'SUCCEEDED']),
        refundedCents: amount(currency, ['REFUNDED']),
      });
      const otherCurrencies = [...new Set(totals.map((t) => t.currency.toUpperCase()))]
        .filter((currency) => currency !== 'USD')
        .map((currency) => ({ currency, ...amountsIn(currency) }));
      const count = (rows: typeof totals) => rows.reduce((sum, t) => sum + t._count.id, 0);

      res.json({
        success: true,
        data: {
          summary: {
            estimatedMrrCents: mrr.mrrCents,
            ...amountsIn('USD'),
            otherCurrencies,
            failedPaymentsCount: count(totals.filter((t) => t.status === 'FAILED')),
            totalTransactions: count(totals),
            totalInvoices,
          },
          transactions,
          invoices,
          webhookEvents,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 4. AI USAGE, COST ANALYTICS & ATOMIC IDEMPOTENT CREDIT ADJUSTMENTS
// ============================================================================

adminOperationsRouter.get(
  '/ai-usage',
  requireAdminPermission('admin:ai:read'),
  async (req, res, next) => {
    try {
      const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30) || 30));
      const since = new Date(Date.now() - days * 86_400_000);
      const organizationId =
        typeof req.query.organizationId === 'string' && req.query.organizationId.trim()
          ? req.query.organizationId.trim()
          : undefined;

      const where: Prisma.AIUsageRecordWhereInput = {
        createdAt: { gte: since },
        ...(organizationId ? { organizationId } : {}),
      };

      const [agg, byModel, byOrg, adjustments, recentRecords] = await Promise.all([
        prisma.aIUsageRecord.aggregate({
          where,
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
          _avg: { latencyMs: true },
          _max: { latencyMs: true },
        }),
        prisma.aIUsageRecord.groupBy({
          by: ['providerType', 'modelKey'],
          where,
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
          _avg: { latencyMs: true },
          orderBy: { _count: { id: 'desc' } },
        }),
        prisma.aIUsageRecord.groupBy({
          by: ['organizationId'],
          where,
          _count: { id: true },
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
          orderBy: { _count: { id: 'desc' } },
          take: 20,
        }),
        prisma.adminCreditAdjustment.findMany({
          where: organizationId ? { organizationId } : {},
          include: {
            organization: { select: { id: true, name: true } },
            adminUser: { select: { email: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.aIUsageRecord.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);

      const orgIds = byOrg.map((o) => o.organizationId);
      const orgMeta = orgIds.length
        ? await prisma.organization.findMany({
            where: { id: { in: orgIds } },
            select: {
              id: true,
              name: true,
              subscription: { select: { creditsRemaining: true } },
            },
          })
        : [];
      const orgMap = new Map(orgMeta.map((o) => [o.id, o]));

      res.json({
        success: true,
        data: {
          days,
          summary: {
            requests: agg._count.id,
            inputTokens: agg._sum.inputTokens ?? 0,
            outputTokens: agg._sum.outputTokens ?? 0,
            estimatedCostUsd: Number((agg._sum.estimatedCostUsd ?? 0).toFixed(4)),
            avgLatencyMs: Math.round(agg._avg.latencyMs ?? 0),
            maxLatencyMs: agg._max.latencyMs ?? 0,
          },
          byModel: byModel.map((m) => ({
            providerType: m.providerType,
            modelKey: m.modelKey,
            requests: m._count.id,
            inputTokens: m._sum.inputTokens ?? 0,
            outputTokens: m._sum.outputTokens ?? 0,
            estimatedCostUsd: Number((m._sum.estimatedCostUsd ?? 0).toFixed(4)),
            avgLatencyMs: Math.round(m._avg.latencyMs ?? 0),
          })),
          byOrganization: byOrg.map((o) => {
            const meta = orgMap.get(o.organizationId);
            return {
              organizationId: o.organizationId,
              organizationName: meta?.name ?? `Archived Org (${o.organizationId.slice(0, 8)})`,
              creditsRemaining: meta?.subscription?.creditsRemaining ?? null,
              requests: o._count.id,
              inputTokens: o._sum.inputTokens ?? 0,
              outputTokens: o._sum.outputTokens ?? 0,
              estimatedCostUsd: Number((o._sum.estimatedCostUsd ?? 0).toFixed(4)),
            };
          }),
          adjustments,
          recentRecords,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/ai-usage/credit-adjustments',
  requireAdminPermission('admin:ai:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          organizationId: z.string().uuid(),
          deltaCredits: z.coerce.number().int().refine((n) => n !== 0, 'Delta cannot be 0'),
          reason: z.string().trim().min(3).max(500),
          idempotencyKey: z.string().trim().min(6).max(120),
        })
        .parse(req.body);

      const existing = await prisma.adminCreditAdjustment.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        res.status(200).json({ success: true, data: { adjustment: existing, duplicate: true } });
        return;
      }

      const result = await prisma.$transaction(async (tx) => {
        // Row-locked read-modify-write: concurrent adjustments and AI deductions cannot be lost.
        const { subscriptionId, adjustment, balanceBefore, balanceAfter } = await applyLedgeredCreditChange(tx, {
          organizationId: input.organizationId,
          adminUserId: req.auth!.userId,
          idempotencyKey: input.idempotencyKey,
          reason: input.reason,
          nextBalance: (current) => current + input.deltaCredits,
        });
        const sub = { id: subscriptionId, creditsRemaining: balanceBefore };
        const updatedSub = { creditsRemaining: balanceAfter };

        await tx.auditLog.create({
          data: {
            organizationId: input.organizationId,
            userId: req.auth!.userId,
            action: 'ADMIN_CREDIT_ADJUSTMENT',
            resource: 'Subscription',
            resourceId: sub.id,
            details: {
              deltaCredits: input.deltaCredits,
              balanceBefore: sub.creditsRemaining,
              balanceAfter: updatedSub.creditsRemaining,
              reason: input.reason,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });

        return { adjustment, creditsRemaining: updatedSub.creditsRemaining };
      });

      res.status(201).json({ success: true, data: { ...result, duplicate: false } });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        const dup = await prisma.adminCreditAdjustment.findUnique({
          where: { idempotencyKey: String((req.body as { idempotencyKey?: string })?.idempotencyKey ?? '') },
        });
        if (dup) {
          res.status(200).json({ success: true, data: { adjustment: dup, duplicate: true } });
          return;
        }
      }
      next(err);
    }
  }
);

// ============================================================================
// 5. AGENTS, WORKFLOWS, INBOX MONITOR & INTEGRATIONS OPERATIONS
// ============================================================================

adminOperationsRouter.get(
  '/agents',
  requireAdminPermission('admin:operations:read'),
  async (req, res, next) => {
    try {
      const status = enumFilter('status', AgentStatus, req.query.status);
      const { args, meta } = paging(req.query, 150);
      const where: Prisma.AIAgentWhereInput = { deletedAt: null, ...(status ? { status } : {}) };
      const total = await prisma.aIAgent.count({ where });
      const agents = await prisma.aIAgent.findMany({
        where,
        select: {
          id: true,
          organizationId: true,
          workspaceId: true,
          name: true,
          type: true,
          executionMode: true,
          status: true,
          testedAt: true,
          createdAt: true,
          workspace: {
            select: {
              id: true,
              name: true,
              organization: { select: { id: true, name: true } },
            },
          },
          _count: { select: { executions: true, approvals: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...args,
      });

      const failedExecutions = await prisma.agentExecution.findMany({
        where: { status: 'FAILED' },
        select: {
          id: true,
          agentId: true,
          organizationId: true,
          providerType: true,
          modelKey: true,
          errorMessage: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });

      res.json({
        success: true,
        data: {
          agents: agents.map(({ workspace, type, ...rest }) => ({
            ...rest,
            agentType: type,
            workspace: { id: workspace.id, name: workspace.name },
            organization: workspace.organization,
          })),
          failedExecutions,
        },
        meta: meta(total),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.get(
  '/workflows',
  requireAdminPermission('admin:operations:read'),
  async (_req, res, next) => {
    try {
      const [workflows, executions, enrollments, bullmq] = await Promise.all([
        prisma.workflow.findMany({
          select: {
            id: true,
            organizationId: true,
            workspaceId: true,
            name: true,
            triggerType: true,
            status: true,
            version: true,
            activeVersionId: true,
            createdAt: true,
            workspace: {
              select: {
                name: true,
                organization: { select: { name: true } },
              },
            },
            _count: { select: { executions: true } },
          },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        }),
        prisma.workflowExecution.findMany({
          select: {
            id: true,
            workflowId: true,
            organizationId: true,
            workspaceId: true,
            triggerEvent: true,
            status: true,
            currentNodeKey: true,
            error: true,
            startedAt: true,
            completedAt: true,
            durationMs: true,
            workflow: { select: { name: true } },
          },
          orderBy: { startedAt: 'desc' },
          take: 100,
        }),
        prisma.workflowEnrollment.findMany({
          select: {
            id: true,
            organizationId: true,
            workspaceId: true,
            status: true,
            currentStep: true,
            stopReason: true,
            nextRunAt: true,
            enrolledAt: true,
            sequence: { select: { name: true } },
          },
          orderBy: { enrolledAt: 'desc' },
          take: 50,
        }),
        getBullMQQueueMetrics(),
      ]);

      let failedQueueJobs: Array<{ id?: string; name: string; failedReason?: string; attemptsMade: number }> = [];
      try {
        const failed = await getWorkflowQueue().getFailed(0, 25);
        failedQueueJobs = failed.map((j) => ({
          id: j.id,
          name: j.name,
          failedReason: j.failedReason,
          attemptsMade: j.attemptsMade,
        }));
      } catch {
        // Queue unavailable when Redis offline
      }

      res.json({
        success: true,
        data: { workflows, executions, enrollments, bullmq, failedQueueJobs },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/workflows/executions/:id/retry',
  requireAdminPermission('admin:operations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const exec = await prisma.workflowExecution.findUnique({ where: { id } });
      if (!exec) throw new NotFoundError('WorkflowExecution');

      if (!['FAILED', 'WAITING', 'PENDING'].includes(exec.status)) {
        throw new AppError(400, 'INVALID_EXECUTION_STATE', `Execution in state ${exec.status} cannot be retried`);
      }

      const claimed = await prisma.workflowExecution.updateMany({
        where: { id, status: exec.status },
        data: { status: 'PENDING', error: null, startedAt: new Date() },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'EXECUTION_ALREADY_CLAIMED', 'Execution state changed concurrently');
      }
      // It continues now, so it must not continue a second time when its wait would have ended
      await prisma.workflowSchedule.updateMany({
        where: { executionId: id, status: 'SCHEDULED' },
        data: { status: 'CANCELLED' },
      });

      const wfOrgId =
        exec.organizationId ??
        (await prisma.workflow.findUnique({ where: { id: exec.workflowId }, select: { organizationId: true } }))
          ?.organizationId ??
        '';

      const enq = await enqueueWorkflowExecutionJob({
        executionId: id,
        organizationId: wfOrgId,
        startNodeKey: exec.currentNodeKey ?? undefined,
        actorId: req.auth!.userId,
        idempotencySuffix: `admin_retry_${Date.now()}`,
      });

      if (!enq.queued) {
        await executeWorkflowRun({
          executionId: id,
          startNodeKey: exec.currentNodeKey ?? undefined,
          actorId: req.auth!.userId,
        });
      }

      await prisma.auditLog.create({
        data: {
          organizationId: exec.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_WORKFLOW_RETRY',
          resource: 'WorkflowExecution',
          resourceId: id,
          details: { previousStatus: exec.status, via: enq.via },
        },
      });

      res.json({ success: true, data: { retried: true, via: enq.via } });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/workflows/executions/:id/cancel',
  requireAdminPermission('admin:operations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const exec = await prisma.workflowExecution.findUnique({ where: { id } });
      if (!exec) throw new NotFoundError('WorkflowExecution');

      if (!(await cancelWorkflowRun(id))) throw new ConflictError('This run has already ended.');

      await prisma.auditLog.create({
        data: {
          organizationId: exec.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_WORKFLOW_CANCELLED',
          resource: 'WorkflowExecution',
          resourceId: id,
        },
      });

      res.json({ success: true, data: { cancelled: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.get(
  '/integrations',
  requireAdminPermission('admin:integrations:read'),
  async (req, res, next) => {
    try {
      const status = enumFilter('status', ConnectionStatus, req.query.status);
      const provider = enumFilter('provider', IntegrationProvider, req.query.provider);
      const { args, meta } = paging(req.query, 150);
      const where: Prisma.IntegrationWhereInput = {
        ...(status ? { status } : {}),
        ...(provider ? { provider } : {}),
      };

      const [total, integrations, webhookFailures] = await Promise.all([
        prisma.integration.count({ where }),
        prisma.integration.findMany({
          where,
          select: {
            id: true,
            organizationId: true,
            workspaceId: true,
            provider: true,
            displayName: true,
            status: true,
            lastSyncedAt: true,
            lastError: true,
            webhookSecretVersion: true,
            webhookSecretRotatedAt: true,
            updatedAt: true,
            workspace: {
              select: {
                id: true,
                name: true,
                organization: { select: { id: true, name: true } },
              },
            },
            accounts: { select: { accountEmail: true }, take: 1 },
            oauthTokens: {
              select: { expiresAt: true, scope: true },
              orderBy: { updatedAt: 'desc' },
              take: 1,
            },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          ...args,
        }),
        prisma.webhookEvent.findMany({
          where: { OR: [{ verified: false }, { error: { not: null } }] },
          select: {
            id: true,
            organizationId: true,
            integrationId: true,
            provider: true,
            eventType: true,
            verified: true,
            error: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);

      res.json({
        success: true,
        data: {
          integrations: integrations.map(({ oauthTokens, accounts, workspace, ...rest }) => ({
            ...rest,
            accountEmail: accounts[0]?.accountEmail ?? null,
            workspace: { id: workspace.id, name: workspace.name },
            organization: workspace.organization,
            oauthExpiresAt: oauthTokens[0]?.expiresAt ?? null,
            oauthScope: oauthTokens[0]?.scope ?? null,
          })),
          webhookFailures,
        },
        meta: meta(total),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/integrations/:id/disable',
  requireAdminPermission('admin:integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.integration.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('Integration');

      const updated = await prisma.integration.update({
        where: { id },
        data: { status: 'DISABLED', lastError: 'Disabled by Platform Super Admin' },
        select: { id: true, provider: true, status: true, lastError: true },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_INTEGRATION_DISABLED',
          resource: 'Integration',
          resourceId: id,
          details: { provider: existing.provider },
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminOperationsRouter.post(
  '/integrations/:id/mark-reauth',
  requireAdminPermission('admin:integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.integration.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('Integration');

      const updated = await prisma.integration.update({
        where: { id },
        data: { status: 'REQUIRES_REAUTH', lastError: 'Reauthentication requested by Platform Admin' },
        select: { id: true, provider: true, status: true, lastError: true },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_INTEGRATION_REAUTH_TRIGGERED',
          resource: 'Integration',
          resourceId: id,
          details: { provider: existing.provider },
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// Privacy-safe delivery & queue telemetry only (NEVER leaks private email/LinkedIn message text)
adminOperationsRouter.get(
  '/inbox-monitor',
  requireAdminPermission('admin:operations:read'),
  async (_req, res, next) => {
    try {
      const [
        totalConversations,
        pendingApprovals,
        sentMessages,
        failedMessages,
        bouncedMessages,
        recentFailures,
      ] = await Promise.all([
        prisma.conversation.count(),
        prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
        prisma.message.count({ where: { deliveryStatus: { in: ['SENT', 'DELIVERED'] } } }),
        prisma.message.count({ where: { deliveryStatus: 'FAILED' } }),
        prisma.message.count({ where: { deliveryStatus: 'BOUNCED' } }),
        prisma.message.findMany({
          where: { deliveryStatus: { in: ['FAILED', 'BOUNCED'] } },
          select: {
            id: true,
            organizationId: true,
            conversationId: true,
            providerName: true,
            deliveryStatus: true,
            metadata: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);

      res.json({
        success: true,
        data: {
          summary: {
            totalConversations,
            pendingApprovals,
            sentMessages,
            failedMessages,
            bouncedMessages,
          },
          recentFailures,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
