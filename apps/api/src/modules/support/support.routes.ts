import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { hasAdminPermission } from '@neqtra/types';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { env } from '../../config/env.js';
import { deliverSystemEmail } from '../../lib/dev-mailbox.js';
import { logger } from '../../lib/logger.js';
import { paging } from '../admin/admin-access.js';

export const supportRouter = Router();

supportRouter.use(requireAuth, requireTenantContext);

const MAX_OPEN_TICKETS = 20;
const MAX_DESCRIPTION = 20_000;

/** What a customer may see: never the internal notes or which admin works on it. */
const customerView = {
  id: true,
  subject: true,
  description: true,
  severity: true,
  status: true,
  resolutionNotes: true,
  resolvedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

async function emailSupportTeam(subject: string): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { isPlatformAdmin: true, deletedAt: null },
    select: { email: true, adminPermissions: true },
  });
  const readers = admins.filter((a) => hasAdminPermission(true, a.adminPermissions, 'admin:support:read'));
  await Promise.all(
    readers.slice(0, 10).map((a) =>
      deliverSystemEmail({
        kind: 'support_ticket',
        to: a.email,
        subject: `Support: ${subject}`,
        text: `A customer needs help: ${subject}\n\nOpen it: ${env.APP_URL}/admin/support`,
      })
    )
  );
}

/** The ticket is already saved, so a failing email must not fail the request. */
const tellSupportTeam = (subject: string) =>
  void emailSupportTeam(subject).catch((err) => logger.error({ err }, 'Could not email the support team'));

supportRouter.get(
  '/tickets',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { args, meta } = paging(req.query, 25);
      const where = { organizationId: req.tenant!.organizationId };
      const [tickets, total] = await Promise.all([
        prisma.supportTicket.findMany({
          where,
          select: customerView,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          ...args,
        }),
        prisma.supportTicket.count({ where }),
      ]);
      res.json({ success: true, data: tickets, meta: meta(total) });
    } catch (err) {
      next(err);
    }
  }
);

supportRouter.post(
  '/tickets',
  rejectDuringImpersonation,
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          subject: z.string().trim().min(3).max(200),
          description: z.string().trim().min(5).max(4000),
          severity: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
        })
        .parse(req.body);
      const { organizationId, workspaceId } = req.tenant!;

      const open = await prisma.supportTicket.count({
        where: { organizationId, status: { notIn: ['RESOLVED', 'CLOSED'] } },
      });
      if (open >= MAX_OPEN_TICKETS) {
        throw new AppError(429, 'TOO_MANY_TICKETS', `You already have ${open} open requests. Reply to one of those instead.`);
      }

      const ticket = await prisma.supportTicket.create({
        data: { ...input, organizationId, workspaceId: workspaceId ?? null },
        select: customerView,
      });
      await prisma.auditLog.create({
        data: {
          organizationId,
          userId: req.auth!.userId,
          action: 'SUPPORT_TICKET_OPENED',
          resource: 'SupportTicket',
          resourceId: ticket.id,
          details: { subject: ticket.subject, severity: ticket.severity },
        },
      });
      tellSupportTeam(ticket.subject);
      res.status(201).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

supportRouter.post(
  '/tickets/:id/reply',
  rejectDuringImpersonation,
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { message } = z.object({ message: z.string().trim().min(1).max(4000) }).parse(req.body);
      const ticket = await prisma.supportTicket.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!ticket) throw new NotFoundError('Support request');
      if (ticket.status === 'CLOSED') throw new ConflictError('This request is closed. Please open a new one.');

      const description = `${ticket.description}\n\n— ${req.auth!.email}, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC —\n${message}`;
      if (description.length > MAX_DESCRIPTION) {
        throw new ConflictError('This request has become too long. Please open a new one.');
      }
      // Only when nobody else replied meanwhile, otherwise their text would be lost
      const saved = await prisma.supportTicket.updateMany({
        where: { id: ticket.id, updatedAt: ticket.updatedAt },
        data: { description, status: 'OPEN', resolvedAt: null },
      });
      if (!saved.count) throw new ConflictError('This request just changed. Please try again.');
      tellSupportTeam(ticket.subject);
      res.json({
        success: true,
        data: await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, select: customerView }),
      });
    } catch (err) {
      next(err);
    }
  }
);
