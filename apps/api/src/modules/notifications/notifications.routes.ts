import { Router } from 'express';
import { prisma } from '@neqtra/database';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';
import { z } from 'zod';
import {
  findActiveMembership,
  requireAuth,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

import { verifyApproveToken, type ApproveTokenPayload } from '../../lib/jwt.js';
import { approveReply } from '../ai/approvals.js';
import { isPushService, PUSH_TYPES, sendPush, vapidKeys } from './push.js';

const MAX_DEVICES = 10;
const deviceSchema = z.object({
  subscription: z.object({
    endpoint: z.string().max(1000).refine(isPushService, 'Unknown notification service'),
    keys: z.object({
      p256dh: z.string().regex(/^[\w-]{87}=?$/),
      auth: z.string().regex(/^[\w-]{22}(==)?$/),
    }),
  }),
  label: z.string().trim().min(1).max(60),
  types: z.array(z.enum(PUSH_TYPES)),
});

export const notificationsRouter = Router();

/**
 * The "Approve & send" button in a notification. The background worker has no session, so the
 * code in the notification says which device is asking; everything else is checked here.
 */
notificationsRouter.post('/approve', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().max(1000) }).parse(req.body);
    let claim: ApproveTokenPayload;
    try {
      claim = verifyApproveToken(token);
    } catch {
      throw new UnauthorizedError('This notification is too old. Open Neqtra to approve the reply.');
    }
    const [device, approval] = await Promise.all([
      prisma.pushDevice.findUnique({
        where: { id: claim.deviceId },
        include: { user: { select: { id: true, deletedAt: true } } },
      }),
      prisma.approvalRequest.findUnique({
        where: { id: claim.approvalId },
        include: {
          conversation: {
            select: {
              messages: { where: { direction: 'INBOUND' }, orderBy: { createdAt: 'desc' }, take: 1 },
            },
          },
        },
      }),
    ]);
    if (!device || device.user.deletedAt) {
      throw new UnauthorizedError('This device was signed out of Neqtra.');
    }
    if (approval?.status !== 'PENDING') {
      throw new ConflictError('This reply was already handled.');
    }
    const member = await findActiveMembership(device.userId, approval.organizationId);
    if (!hasPermission(member.role, 'inbox:approve')) {
      throw new ForbiddenError('You can no longer approve replies here.');
    }
    const [latest] = approval.conversation.messages;
    if (latest && latest.createdAt > approval.createdAt) {
      throw new ConflictError('The customer wrote again. Read that first.');
    }
    const result = await approveReply({
      approvalId: approval.id,
      organizationId: approval.organizationId,
      userId: device.userId,
    });
    res.json({
      success: true,
      data: {
        delivered: result.delivered,
        outcomeUnknown: Boolean(result.outcomeUnknown),
        note: result.delivered ? null : (result.deliveryNote ?? null),
      },
    });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.use(requireAuth, requireTenantContext);

notificationsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: {
        organizationId: req.tenant!.organizationId,
        userId: req.auth!.userId,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ success: true, data: notifications });
  } catch (err) {
    next(err);
  }
});

/** The phones and computers that get this user's notifications. */
notificationsRouter.get('/push', async (req: AuthenticatedRequest, res, next) => {
  try {
    const devices = await prisma.pushDevice.findMany({
      where: { userId: req.auth!.userId },
      select: { id: true, endpoint: true, label: true, types: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ success: true, data: { publicKey: vapidKeys().publicKey, devices } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.put('/push', async (req: AuthenticatedRequest, res, next) => {
  try {
    const { subscription, label, types } = deviceSchema.parse(req.body);
    const device = {
      userId: req.auth!.userId,
      ...subscription.keys,
      label,
      types: [...new Set(types)],
    };
    const { endpoint } = subscription;
    // A shared phone belongs to whoever signed in last
    const { id } = await prisma.pushDevice.upsert({
      where: { endpoint },
      update: device,
      create: { ...device, endpoint },
    });
    const extra = await prisma.pushDevice.findMany({
      where: { userId: req.auth!.userId, id: { not: id } },
      orderBy: { updatedAt: 'desc' },
      skip: MAX_DEVICES - 1,
      select: { id: true },
    });
    await prisma.pushDevice.deleteMany({ where: { id: { in: extra.map((d) => d.id) } } });
    res.json({ success: true, data: { id } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/push/:id/test', async (req: AuthenticatedRequest, res, next) => {
  try {
    const device = await prisma.pushDevice.findFirst({
      where: { id: z.string().uuid().parse(req.params.id), userId: req.auth!.userId },
    });
    if (!device) throw new NotFoundError('Device');
    const sent = await sendPush(device, {
      title: 'Notifications work',
      body: 'This is how Neqtra will reach you.',
      url: '/app',
      tag: 'test',
    });
    if (!sent) {
      throw new AppError(
        502,
        'PUSH_FAILED',
        'The notification could not be delivered. Turn notifications off and on again.'
      );
    }
    res.json({ success: true, data: { sent } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.delete('/push/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const { count } = await prisma.pushDevice.deleteMany({
      where: { id: z.string().uuid().parse(req.params.id), userId: req.auth!.userId },
    });
    if (!count) throw new NotFoundError('Device');
    res.json({ success: true, data: { removed: true } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/:id/read', async (req: AuthenticatedRequest, res, next) => {
  try {
    const existing = await prisma.notification.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: req.tenant!.organizationId,
        userId: req.auth!.userId,
      },
    });
    if (!existing) throw new NotFoundError('Notification');
    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: new Date() },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await prisma.notification.updateMany({
      where: {
        organizationId: req.tenant!.organizationId,
        userId: req.auth!.userId,
        readAt: null,
      },
      data: { readAt: new Date() },
    });
    res.json({ success: true, data: { markedRead: result.count } });
  } catch (err) {
    next(err);
  }
});
