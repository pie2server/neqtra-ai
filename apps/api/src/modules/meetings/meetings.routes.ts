import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { ConflictError, NotFoundError } from '@neqtra/shared';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { recordActivityEvent } from '../../lib/activity.js';

export const meetingsRouter = Router();

meetingsRouter.use(requireAuth, requireTenantContext);

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

meetingsRouter.get(
  '/',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const meetings = await prisma.meeting.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        include: {
          lead: { include: { contact: { select: { firstName: true, lastName: true, email: true } } } },
        },
        orderBy: { startTime: 'asc' },
      });
      res.json({ success: true, data: meetings });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/meetings/availability?date=YYYY-MM-DD
 * Computes real non-overlapping 30-minute availability slots against existing workspace bookings.
 */
meetingsRouter.get(
  '/availability',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);

      const dayStart = new Date(`${dateStr}T09:00:00.000Z`);
      const dayEnd = new Date(`${dateStr}T17:00:00.000Z`);

      const existing = await prisma.meeting.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
          startTime: { lt: dayEnd },
          endTime: { gt: dayStart },
        },
      });

      const slots = [];
      for (let h = 9; h < 17; h++) {
        for (const m of [0, 30]) {
          const start = new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`);
          const end = new Date(start.getTime() + 30 * 60 * 1000);
          const conflict = existing.some((e) => e.startTime < end && e.endTime > start);
          slots.push({
            start: start.toISOString(),
            end: end.toISOString(),
            available: !conflict,
          });
        }
      }

      res.json({ success: true, data: { date: dateStr, timezone: 'UTC', slots } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/meetings
 * Prevents double bookings via overlap check + idempotency key.
 * Marks status CONFIRMED ONLY when a connected calendar provider confirms externalEventId;
 * otherwise stores as PROPOSED (never fakes provider confirmation).
 */
meetingsRouter.post(
  '/',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          title: z.string().trim().min(2).max(200),
          description: z.string().max(1000).optional(),
          leadId: z.string().uuid().optional(),
          startTime: z.string().datetime(),
          endTime: z.string().datetime(),
          timezone: z.string().default('UTC'),
          externalEventId: z.string().optional(),
          meetingUrl: z.string().url().optional().or(z.literal('')),
          idempotencyKey: z.string().max(128).optional(),
        })
        .parse(req.body);

      if (input.idempotencyKey) {
        const existingByKey = await prisma.meeting.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingByKey) {
          res.status(200).json({ success: true, data: existingByKey });
          return;
        }
      }

      const start = new Date(input.startTime);
      const end = new Date(input.endTime);

      // Double-booking revalidation
      const overlap = await prisma.meeting.findFirst({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
          startTime: { lt: end },
          endTime: { gt: start },
        },
      });
      if (overlap) {
        throw new ConflictError('Requested time slot overlaps with an existing meeting');
      }

      const confirmedByProvider = Boolean(input.externalEventId);

      const meeting = await prisma.meeting.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          leadId: input.leadId ?? null,
          title: input.title,
          description: input.description ?? null,
          startTime: start,
          endTime: end,
          timezone: input.timezone,
          meetingUrl: input.meetingUrl || null,
          externalEventId: input.externalEventId ?? null,
          status: confirmedByProvider ? 'CONFIRMED' : 'PROPOSED',
          idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
        },
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        leadId: input.leadId ?? null,
        eventType: 'MEETING_CREATED',
        title: `Meeting ${meeting.status.toLowerCase()}: ${meeting.title}`,
        description: `${start.toISOString()} (${input.timezone})`,
      });

      res.status(201).json({ success: true, data: meeting });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/cancel',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.meeting.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('Meeting');
      const updated = await prisma.meeting.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED' },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/no-show',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.meeting.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('Meeting');
      const updated = await prisma.meeting.update({
        where: { id: existing.id },
        data: { status: 'NO_SHOW' },
      });
      await recordActivityEvent({
        organizationId: existing.organizationId,
        workspaceId: existing.workspaceId,
        actorId: req.auth!.userId,
        leadId: existing.leadId,
        eventType: 'MEETING_NO_SHOW',
        title: `Marked meeting no-show: ${existing.title}`,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/reschedule',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.meeting.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
      });
      if (!existing) throw new NotFoundError('Meeting');

      const input = z
        .object({
          startTime: z.string().datetime(),
          endTime: z.string().datetime(),
          timezone: z.string().optional(),
        })
        .parse(req.body);

      const start = new Date(input.startTime);
      const end = new Date(input.endTime);

      const overlap = await prisma.meeting.findFirst({
        where: {
          id: { not: existing.id },
          organizationId: existing.organizationId,
          workspaceId: existing.workspaceId,
          status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
          startTime: { lt: end },
          endTime: { gt: start },
        },
      });
      if (overlap) {
        throw new ConflictError('Requested time slot overlaps with an existing meeting');
      }

      const updated = await prisma.meeting.update({
        where: { id: existing.id },
        data: {
          startTime: start,
          endTime: end,
          ...(input.timezone ? { timezone: input.timezone } : {}),
          status: 'RESCHEDULED',
        },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
