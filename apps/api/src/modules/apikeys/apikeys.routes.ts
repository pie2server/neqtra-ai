import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { NotFoundError, sha256 } from '@neqtra/shared';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const apiKeysRouter = Router();

const AREAS = ['agents', 'analytics', 'inbox', 'integrations', 'knowledge', 'leads', 'meetings', 'workflows', 'workspaces', 'webhooks'];
/** `*`, or an area with one action: leads:read, inbox:approve, meetings:* */
const scope = z.string().refine((s) => {
  if (s === '*') return true;
  const [area, action, ...rest] = s.split(':');
  return !rest.length && AREAS.includes(area) && ['read', 'write', 'reply', 'approve', 'trigger', '*'].includes(action);
}, 'This permission does not exist');

apiKeysRouter.use(requireAuth, requireTenantContext);

apiKeysRouter.get(
  '/',
  requirePermission('apikeys:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const keys = await prisma.aPIKey.findMany({
        where: { organizationId: req.tenant!.organizationId, revokedAt: null },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          lastUsedAt: true,
          expiresAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: keys });
    } catch (err) {
      next(err);
    }
  }
);

apiKeysRouter.post(
  '/',
  rejectDuringImpersonation,
  requirePermission('apikeys:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          name: z.string().trim().min(2).max(80),
          scopes: z.array(scope).min(1).max(50).default(['leads:read', 'leads:write', 'webhooks:trigger']),
          expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
        })
        .parse(req.body);

      const rawKey = `nq_live_${crypto.randomBytes(24).toString('hex')}`;
      const created = await prisma.aPIKey.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId: req.tenant!.workspaceId ?? null,
          createdByUserId: req.auth!.userId,
          name: input.name,
          keyPrefix: rawKey.slice(0, 14),
          keyHash: sha256(rawKey),
          scopes: input.scopes,
          expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null,
        },
        select: { id: true, name: true, keyPrefix: true, scopes: true, expiresAt: true, createdAt: true },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          action: 'API_KEY_CREATED',
          resource: 'APIKey',
          resourceId: created.id,
        },
      });

      res.status(201).json({ success: true, data: { apiKey: created, plaintextKey: rawKey } });
    } catch (err) {
      next(err);
    }
  }
);

apiKeysRouter.delete(
  '/:id',
  requirePermission('apikeys:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.aPIKey.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('APIKey');

      await prisma.aPIKey.update({
        where: { id: existing.id },
        data: { revokedAt: existing.revokedAt ?? new Date() },
      });
      if (!existing.revokedAt) {
        await prisma.auditLog.create({
          data: {
            organizationId: req.tenant!.organizationId,
            userId: req.auth!.userId,
            action: 'API_KEY_REVOKED',
            resource: 'APIKey',
            resourceId: existing.id,
            details: { name: existing.name, keyPrefix: existing.keyPrefix },
          },
        });
      }

      res.json({ success: true, data: { revoked: true } });
    } catch (err) {
      next(err);
    }
  }
);
