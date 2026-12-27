import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { AppError, NotFoundError, sha256, ConflictError } from '@neqtra/shared';
import { requireAdminPermission, type AuthenticatedRequest } from '../../middleware/auth.js';
import { env } from '../../config/env.js';
import { signAccessToken } from '../../lib/jwt.js';
import { callRules, loadCallRules, parseSettingValue, SECRET_PREFIX } from '../../lib/platform-settings.js';
import { logger } from '../../lib/logger.js';
import { republishReceptionists, syncAllReceptionists } from '../receptionist/receptionist.service.js';
import { notifyMembers } from '../notifications/notify.js';
import { paging } from './admin-access.js';

export const adminGovernanceRouter = Router();

// ============================================================================
// 1. PLATFORM SECURITY & AUDIT CENTER
// ============================================================================

adminGovernanceRouter.get(
  '/security/events',
  requireAdminPermission('admin:security:read'),
  async (_req, res, next) => {
    try {
      const [securityAuditLogs, webhookFailures, activeImpersonations, activeApiKeys, adminUsers] =
        await Promise.all([
          prisma.auditLog.findMany({
            where: {
              OR: [
                { action: { startsWith: 'ADMIN_' } },
                { action: { contains: 'AUTH' } },
                { action: { contains: 'LOGIN' } },
                { action: { contains: 'REVOKE' } },
                { action: { contains: 'SUSPEND' } },
                { action: { contains: 'IMPERSONAT' } },
                { action: { contains: 'API_KEY' } },
                { action: { contains: 'BILLING' } },
              ],
            },
            include: {
              user: { select: { email: true, fullName: true } },
              organization: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
          }),
          prisma.webhookEvent.findMany({
            where: { OR: [{ verified: false }, { error: { not: null } }] },
            select: {
              id: true,
              organizationId: true,
              provider: true,
              eventType: true,
              verified: true,
              error: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          }),
          prisma.impersonationSession.findMany({
            include: {
              adminUser: { select: { email: true, fullName: true } },
              targetUser: { select: { email: true, fullName: true } },
              organization: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          }),
          prisma.aPIKey.findMany({
            where: { revokedAt: null },
            select: {
              id: true,
              organizationId: true,
              name: true,
              keyPrefix: true,
              scopes: true,
              lastUsedAt: true,
              createdAt: true,
              organization: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 50,
          }),
          prisma.user.findMany({
            where: { isPlatformAdmin: true, deletedAt: null },
            select: {
              id: true,
              email: true,
              fullName: true,
              adminPermissions: true,
              lastLoginAt: true,
              createdAt: true,
            },
          }),
        ]);

      res.json({
        success: true,
        data: {
          securityAuditLogs,
          webhookFailures,
          activeImpersonations,
          activeApiKeys,
          adminUsers,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 2. CUSTOMER SUPPORT TICKETS & CONTROLLED EXPLICIT IMPERSONATION
// ============================================================================

adminGovernanceRouter.get(
  '/support/tickets',
  requireAdminPermission('admin:support:read'),
  async (req, res, next) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const severity = typeof req.query.severity === 'string' ? req.query.severity.trim() : '';

      const { args, meta } = paging(req.query, 100);
      const where: Prisma.SupportTicketWhereInput = {
        ...(status && status !== 'ALL' ? { status } : {}),
        ...(severity && severity !== 'ALL' ? { severity } : {}),
      };
      const total = await prisma.supportTicket.count({ where });
      const tickets = await prisma.supportTicket.findMany({
        where,
        include: {
          organization: { select: { id: true, name: true, slug: true, status: true } },
          assignedAdmin: { select: { id: true, email: true, fullName: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...args,
      });

      res.json({ success: true, data: tickets, meta: meta(total) });
    } catch (err) {
      next(err);
    }
  }
);

adminGovernanceRouter.post(
  '/support/tickets',
  requireAdminPermission('admin:support:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          organizationId: z.string().uuid(),
          workspaceId: z.string().uuid().optional().nullable(),
          subject: z.string().trim().min(3).max(200),
          description: z.string().trim().min(5).max(4000),
          severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
          assignedAdminId: z.string().uuid().optional().nullable(),
        })
        .parse(req.body);

      const org = await prisma.organization.findFirst({
        where: { id: input.organizationId, deletedAt: null },
      });
      if (!org) throw new NotFoundError('Organization');

      const ticket = await prisma.supportTicket.create({
        data: {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId ?? null,
          subject: input.subject,
          description: input.description,
          severity: input.severity,
          assignedAdminId: input.assignedAdminId ?? req.auth!.userId,
        },
        include: {
          organization: { select: { id: true, name: true, slug: true, status: true } },
          assignedAdmin: { select: { id: true, email: true, fullName: true } },
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: input.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_SUPPORT_TICKET_CREATED',
          resource: 'SupportTicket',
          resourceId: ticket.id,
          details: { subject: input.subject, severity: input.severity },
        },
      });

      res.status(201).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

adminGovernanceRouter.patch(
  '/support/tickets/:id',
  requireAdminPermission('admin:support:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const input = z
        .object({
          status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']).optional(),
          severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
          assignedAdminId: z.string().uuid().nullable().optional(),
          internalNotes: z.string().max(4000).nullable().optional(),
          resolutionNotes: z.string().max(4000).nullable().optional(),
        })
        .parse(req.body);

      const existing = await prisma.supportTicket.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('SupportTicket');

      const updated = await prisma.supportTicket.update({
        where: { id },
        data: {
          ...input,
          ...(input.status
            ? {
                resolvedAt: ['RESOLVED', 'CLOSED'].includes(input.status)
                  ? (existing.resolvedAt ?? new Date())
                  : null,
              }
            : {}),
        },
        include: {
          organization: { select: { id: true, name: true, slug: true, status: true } },
          assignedAdmin: { select: { id: true, email: true, fullName: true } },
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_SUPPORT_TICKET_UPDATED',
          resource: 'SupportTicket',
          resourceId: id,
          details: input,
        },
      });

      const answered = input.resolutionNotes && input.resolutionNotes !== existing.resolutionNotes;
      if (answered || (input.status === 'RESOLVED' && existing.status !== 'RESOLVED')) {
        const opened = await prisma.auditLog.findFirst({
          where: { organizationId: existing.organizationId, action: 'SUPPORT_TICKET_OPENED', resourceId: id },
          select: { userId: true },
        });
        await notifyMembers({
          organizationId: existing.organizationId,
          workspaceId: null,
          userIds: opened?.userId ? [opened.userId] : [],
          permission: 'org:billing',
          type: 'TEAM',
          title: `Support answered: ${existing.subject}`,
          body: input.resolutionNotes || 'Your request was marked as resolved.',
          linkUrl: '/app/support',
        });
      }

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminGovernanceRouter.post(
  '/support/impersonate',
  requireAdminPermission('admin:impersonate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!env.ADMIN_IMPERSONATION_ENABLED) {
        throw new AppError(
          403,
          'IMPERSONATION_DISABLED',
          'Opening the app as a customer is switched off on this server.'
        );
      }
      const input = z
        .object({
          organizationId: z.string().uuid(),
          targetUserId: z.string().uuid().optional(),
          reason: z.string().trim().min(8, 'Explicit support reason (min 8 chars) is required').max(300),
        })
        .parse(req.body);

      const org = await prisma.organization.findFirst({
        where: { id: input.organizationId, deletedAt: null },
        include: {
          workspaces: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 1 },
          members: {
            include: { user: { select: { id: true, email: true, fullName: true, deletedAt: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!org) throw new NotFoundError('Organization');

      const activeMembers = org.members.filter((m) => !m.user.deletedAt);
      const chosenMember = input.targetUserId
        ? activeMembers.find((m) => m.userId === input.targetUserId)
        : activeMembers.find((m) => m.role === 'ORG_OWNER') ?? activeMembers[0];

      if (!chosenMember) {
        throw new AppError(404, 'TARGET_MEMBER_NOT_FOUND', 'No active customer member found for impersonation');
      }

      const sessionId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // strict 30-min lifetime

      const token = signAccessToken(
        {
          sub: chosenMember.user.id,
          email: chosenMember.user.email,
          isPlatformAdmin: false, // NEVER grant Super Admin privileges on impersonation token
          impersonation: {
            sessionId,
            adminUserId: req.auth!.userId,
            organizationId: org.id,
            reason: input.reason,
          },
        },
        { expiresIn: '30m' }
      );

      const session = await prisma.impersonationSession.create({
        data: {
          id: sessionId,
          adminUserId: req.auth!.userId,
          targetUserId: chosenMember.user.id,
          organizationId: org.id,
          reason: input.reason,
          tokenHash: sha256(token),
          expiresAt,
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: org.id,
          userId: req.auth!.userId,
          action: 'ADMIN_IMPERSONATION_STARTED',
          resource: 'ImpersonationSession',
          resourceId: session.id,
          details: {
            targetUserId: chosenMember.user.id,
            targetEmail: chosenMember.user.email,
            reason: input.reason,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });

      res.status(201).json({
        success: true,
        data: {
          sessionId: session.id,
          accessToken: token,
          expiresAt: expiresAt.toISOString(),
          impersonation: {
            sessionId: session.id,
            adminUserId: req.auth!.userId,
            targetUserId: chosenMember.user.id,
            targetEmail: chosenMember.user.email,
            organizationId: org.id,
            organizationName: org.name,
            reason: input.reason,
            expiresAt: expiresAt.toISOString(),
          },
          targetWorkspaceId: org.workspaces[0]?.id ?? null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminGovernanceRouter.post(
  '/support/impersonate/:id/end',
  requireAdminPermission('admin:impersonate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const sess = await prisma.impersonationSession.findUnique({ where: { id } });
      if (!sess) throw new NotFoundError('ImpersonationSession');

      await prisma.impersonationSession.update({
        where: { id },
        data: { endedAt: new Date() },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: sess.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_IMPERSONATION_ENDED',
          resource: 'ImpersonationSession',
          resourceId: id,
          details: { targetUserId: sess.targetUserId, endedBy: 'admin_panel' },
        },
      });

      res.json({ success: true, data: { ended: true } });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// 3. PLATFORM SETTINGS
// ============================================================================

const DEFAULT_SETTINGS: Array<{
  key: string;
  value: unknown;
  description: string;
  isPublicSafe: boolean;
}> = [
  {
    key: 'maintenance_mode',
    value: false,
    description: 'When enabled, displays platform maintenance banner across client workspaces',
    isPublicSafe: true,
  },
  {
    key: 'signups_enabled',
    value: true,
    description: 'Allow public self-serve organization registrations on /register',
    isPublicSafe: true,
  },
  {
    key: 'admin_two_factor_required',
    value: false,
    description: 'Admins must use two-step sign-in to open this console',
    isPublicSafe: false,
  },
  {
    key: 'default_plan_code',
    value: 'starter',
    description: 'Default plan assigned to newly registered organizations',
    isPublicSafe: false,
  },
  {
    key: 'default_trial_days',
    value: 14,
    description: 'Default trial duration in days for new organizations',
    isPublicSafe: false,
  },
  {
    key: 'default_ai_credit_limit',
    value: 1000,
    description: 'Baseline AI credits provisioned on trial start',
    isPublicSafe: false,
  },
  {
    key: 'inbound_calls_paused',
    value: false,
    description: 'Emergency stop: the AI answers no calls. Callers reach the backup phone, if the customer has one',
    isPublicSafe: false,
  },
  {
    key: 'call_credits_per_minute',
    value: 2,
    description: 'AI credits charged for every started minute of an answered call',
    isPublicSafe: false,
  },
  {
    key: 'call_max_minutes',
    value: 15,
    description: 'The AI ends a call after this many minutes (1 to 60)',
    isPublicSafe: false,
  },
  {
    key: 'low_credit_warning',
    value: 100,
    description: 'Customers are warned when fewer credits than this are left. 0 turns the warning off',
    isPublicSafe: false,
  },
];

adminGovernanceRouter.get(
  '/settings',
  requireAdminPermission('admin:settings:manage'),
  async (_req, res, next) => {
    try {
      const stored = await prisma.platformSetting.findMany({
        where: { NOT: { key: { startsWith: SECRET_PREFIX } } },
        orderBy: { key: 'asc' },
      });
      const map = new Map(stored.map((s) => [s.key, s]));
      const merged = DEFAULT_SETTINGS.map((d) => map.get(d.key) ?? { id: null, ...d, updatedAt: null });
      for (const item of stored) {
        if (!DEFAULT_SETTINGS.some((d) => d.key === item.key)) {
          merged.push(item);
        }
      }
      res.json({ success: true, data: merged });
    } catch (err) {
      next(err);
    }
  }
);

adminGovernanceRouter.put(
  '/settings',
  requireAdminPermission('admin:settings:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          // Service keys have their own screen, which encrypts them
          key: z.string().trim().min(2).max(80).refine((k) => !k.startsWith(SECRET_PREFIX)),
          value: z.unknown(),
          description: z.string().max(300).optional(),
          isPublicSafe: z.boolean().optional(),
        })
        .parse(req.body);
      const value = parseSettingValue(input.key, input.value) as Prisma.InputJsonValue;
      if (input.key === 'admin_two_factor_required' && value === true && !req.auth!.twoFactorEnabled) {
        throw new ConflictError('Turn on two-step sign-in for your own account first, or you would lock yourself out.');
      }
      if (input.key === 'default_plan_code') {
        const plan = await prisma.plan.findFirst({ where: { code: String(value), isActive: true } });
        if (!plan) throw new NotFoundError(`Active plan "${String(value)}"`);
      }

      const saved = await prisma.platformSetting.upsert({
        where: { key: input.key },
        update: {
          value,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isPublicSafe !== undefined ? { isPublicSafe: input.isPublicSafe } : {}),
          updatedById: req.auth!.userId,
        },
        create: {
          key: input.key,
          value,
          description: input.description ?? null,
          isPublicSafe: input.isPublicSafe ?? false,
          updatedById: req.auth!.userId,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_PLATFORM_SETTING_UPDATED',
          resource: 'PlatformSetting',
          resourceId: saved.id,
          details: { key: saved.key, value },
        },
      });
      if (saved.key in callRules) {
        await loadCallRules();
        if (saved.key === 'call_max_minutes') await republishReceptionists();
        syncAllReceptionists().catch((err) => logger.error({ err }, 'receptionist.sweep_failed'));
      }

      res.json({ success: true, data: saved });
    } catch (err) {
      next(err);
    }
  }
);
