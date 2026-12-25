import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { AppError, ConflictError, ForbiddenError, verifyPassword } from '@neqtra/shared';
import { hasPermission, type Permission } from '@neqtra/types';
import { clearSignInAttempts, takeSignInAttempt } from '../../lib/attempts.js';
import { logger } from '../../lib/logger.js';
import {
  findActiveMembership,
  rejectDuringImpersonation,
  requireAuth,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { sendSecurityNotice } from '../auth/account-emails.js';
import { endStripeSubscription } from '../billing/stripe.js';

/** What an owner does with the organization itself: activity log, download, close. Under /organizations. */
export const organizationAccountRouter = Router();
organizationAccountRouter.use(requireAuth);

async function requireRole(req: AuthenticatedRequest, permission: Permission): Promise<string> {
  const id = z.string().uuid().parse(req.params.id);
  const membership = await findActiveMembership(req.auth!.userId, id, req.auth!.twoFactorEnabled);
  if (!hasPermission(membership.role, permission)) throw new ForbiddenError(`Missing permission: ${permission}`);
  return id;
}

async function requireOwner(req: AuthenticatedRequest): Promise<string> {
  const id = z.string().uuid().parse(req.params.id);
  const membership = await findActiveMembership(req.auth!.userId, id, req.auth!.twoFactorEnabled);
  if (membership.role !== 'ORG_OWNER') throw new ForbiddenError('Only an owner can do this.');
  return id;
}

/** Who did what. Our own team's internal notes stay out, but it does show when support looked in. */
organizationAccountRouter.get(
  '/:id/activity',
  rejectDuringImpersonation,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = await requireRole(req, 'org:write');
      const page = Math.min(100_000, Math.max(1, Math.floor(Number(req.query.page)) || 1));
      const limit = 50;
      const where: Prisma.AuditLogWhereInput = {
        organizationId,
        OR: [{ NOT: { action: { startsWith: 'ADMIN_' } } }, { action: { startsWith: 'ADMIN_IMPERSONATION' } }],
      };
      const [rows, total, members] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          include: { user: { select: { id: true, fullName: true, email: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.auditLog.count({ where }),
        prisma.organizationMember.findMany({ where: { organizationId }, select: { userId: true } }),
      ]);
      const isMember = new Set(members.map((m) => m.userId));
      res.json({
        success: true,
        data: rows.map((r) => {
          const member = r.user && isMember.has(r.user.id);
          return {
            id: r.id,
            action: r.action,
            resource: r.resource,
            createdAt: r.createdAt,
            who: !r.user ? 'System' : member ? r.user.fullName : 'Someone outside your team',
            email: member ? r.user!.email : null,
            ipAddress: member ? r.ipAddress : null,
          };
        }),
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (err) {
      next(err);
    }
  }
);

type Page = { take: number; skip?: number; cursor?: { id: string }; orderBy: { id: 'asc' } };

/** Everything the customer made. Connection passwords, tokens and keys are left out. */
const EXPORT: Record<string, (organizationId: string, page: Page) => Promise<Array<{ id: string }>>> = {
  workspaces: (organizationId, page) => prisma.workspace.findMany({ where: { organizationId }, ...page }),
  members: (organizationId, page) =>
    prisma.organizationMember.findMany({
      where: { organizationId },
      select: { id: true, role: true, joinedAt: true, user: { select: { fullName: true, email: true } } },
      ...page,
    }),
  contacts: (organizationId, page) => prisma.contact.findMany({ where: { organizationId }, ...page }),
  leads: (organizationId, page) => prisma.lead.findMany({ where: { organizationId }, ...page }),
  conversations: (organizationId, page) => prisma.conversation.findMany({ where: { organizationId }, ...page }),
  messages: (organizationId, page) => prisma.message.findMany({ where: { organizationId }, ...page }),
  notes: (organizationId, page) => prisma.internalNote.findMany({ where: { organizationId }, ...page }),
  meetings: (organizationId, page) =>
    prisma.meeting.findMany({ where: { organizationId }, omit: { manageToken: true }, ...page }),
  calls: (organizationId, page) => prisma.callSession.findMany({ where: { organizationId }, ...page }),
  invoices: (organizationId, page) => prisma.invoice.findMany({ where: { organizationId }, ...page }),
};

async function write(res: Response, text: string): Promise<void> {
  if (!res.write(text) && !res.destroyed) {
    await new Promise<void>((resolve) => {
      const go = () => {
        res.off('drain', go);
        res.off('close', go);
        resolve();
      };
      res.on('drain', go);
      res.on('close', go);
    });
  }
}

organizationAccountRouter.get(
  '/:id/export',
  rejectDuringImpersonation,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = await requireOwner(req);
      const organization = await prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { id: true, name: true, billingEmail: true, website: true, createdAt: true },
      });
      await logActivity(req, organizationId, 'ORGANIZATION_DATA_EXPORTED');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="neqtra-data.json"');
      await write(res, `{"exportedAt":${JSON.stringify(new Date())},"organization":${JSON.stringify(organization)}`);
      for (const [name, read] of Object.entries(EXPORT)) {
        await write(res, `,\n"${name}":[`);
        let last: string | undefined;
        for (;;) {
          const rows = await read(organizationId, {
            take: 500,
            orderBy: { id: 'asc' },
            ...(last ? { skip: 1, cursor: { id: last } } : {}),
          });
          if (rows.length) await write(res, `${last ? ',' : ''}\n${rows.map((r) => JSON.stringify(r)).join(',\n')}`);
          if (rows.length < 500 || res.destroyed) break;
          last = rows[rows.length - 1].id;
        }
        if (res.destroyed) return;
        await write(res, ']');
      }
      res.end('}\n');
    } catch (err) {
      if (!res.headersSent) return next(err);
      logger.error({ err: (err as Error).message }, 'organization.export_failed');
      res.destroy();
    }
  }
);

const logActivity = (req: AuthenticatedRequest & Request, organizationId: string, action: string) =>
  prisma.auditLog.create({
    data: {
      organizationId,
      userId: req.auth!.userId,
      action,
      resource: 'Organization',
      resourceId: organizationId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    },
  });

/**
 * Closes the organization: payments, sending and access stop at once. The data stays until an admin
 * deletes it, so a mistake can be undone.
 */
organizationAccountRouter.post(
  '/:id/close',
  rejectDuringImpersonation,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = await requireOwner(req);
      const input = z.object({ password: z.string().min(1), name: z.string() }).parse(req.body);
      const [user, org] = await Promise.all([
        prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } }),
        prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, include: { subscription: true } }),
      ]);
      await takeSignInAttempt(user.email);
      if (!(await verifyPassword(input.password, user.passwordHash))) {
        throw new AppError(400, 'CURRENT_PASSWORD_INCORRECT', 'The password is incorrect.');
      }
      await clearSignInAttempts(user.email);
      if (input.name.trim() !== org.name) throw new ConflictError('Type the name of the organization exactly.');

      // First: a closed customer must not keep being charged. If this fails, nothing is closed.
      const sub = org.subscription;
      if (sub?.provider === 'STRIPE' && sub.externalSubId && sub.status !== 'CANCELLED') {
        await endStripeSubscription(sub.externalSubId, { creditUnusedTime: false });
      }
      const now = new Date();
      await prisma.$transaction([
        prisma.organization.update({ where: { id: organizationId }, data: { deletedAt: now, status: 'CANCELLED' } }),
        prisma.subscription.updateMany({
          where: { organizationId },
          data: { status: 'CANCELLED', cancelledAt: now },
        }),
        prisma.aPIKey.updateMany({ where: { organizationId, revokedAt: null }, data: { revokedAt: now } }),
      ]);
      await logActivity(req, organizationId, 'ORGANIZATION_CLOSED');
      sendSecurityNotice(
        user,
        `${org.name} was closed on Neqtra`,
        `You closed ${org.name}. Nobody can open it any more and nothing is charged. If you change your mind, write to our support team.`
      );
      res.json({ success: true, data: { closed: true } });
    } catch (err) {
      next(err);
    }
  }
);
