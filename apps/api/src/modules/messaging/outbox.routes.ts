import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { assertOutboxReady, reconcileDelivery } from './outbox.service.js';

/** Review and reconcile outbound deliveries whose provider outcome is unknown, in every flag state. */
export const outboxRouter = Router();
outboxRouter.use(requireAuth, requireTenantContext, (_req, _res, next) => {
  assertOutboxReady().then(() => next(), next);
});

outboxRouter.get('/', requirePermission('inbox:approve'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { state } = z
      .object({ state: z.enum(['PENDING', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN']).default('UNKNOWN') })
      .parse(req.query);
    const deliveries = await prisma.outboundDelivery.findMany({
      where: {
        organizationId: req.tenant!.organizationId,
        ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        state,
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: deliveries });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/outbound-deliveries/:id/reconcile
 * SENT: the message was found at the provider (e.g. in the Sent folder); completes the delivery.
 * NOT_SENT: confirmed absent; fails it so the sender may retry (approvals return to PENDING).
 * For a sequence step NOT_SENT stops the enrollment unless `resend: true` is an explicit choice.
 * Repeating the same decision returns 200 with `replayed: true`; every decision is audited.
 */
outboxRouter.post('/:id/reconcile', requirePermission('inbox:approve'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        outcome: z.enum(['SENT', 'NOT_SENT']),
        providerMessageId: z.string().trim().min(1).max(255).optional(),
        evidence: z.string().trim().min(3).max(2000),
        resend: z.boolean().optional(),
      })
      .parse(req.body);
    const { delivery, replayed } = await reconcileDelivery({
      id: String(req.params.id),
      organizationId: req.tenant!.organizationId,
      workspaceId: req.tenant!.workspaceId,
      actorId: req.auth!.userId,
      ...input,
    });
    res.json({ success: true, data: delivery, replayed });
  } catch (err) {
    next(err);
  }
});
