import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { NotFoundError, slugify } from '@neqtra/shared';
import { isValidIanaTimeZone } from '../../lib/timezone.js';
import { enforcePlanQuota } from '../../lib/plan-limits.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';

export const workspacesRouter = Router();

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((val) => isValidIanaTimeZone(val), { message: 'Invalid IANA timezone identifier' });

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(100),
  timezone: timezoneSchema.default('UTC'),
  defaultLanguage: z.string().trim().min(2).max(10).default('en'),
});

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  timezone: timezoneSchema.optional(),
  defaultLanguage: z.string().trim().min(2).max(10).optional(),
  companyProfile: z.record(z.string(), z.any()).optional(),
});

workspacesRouter.use(requireAuth, requireTenantContext);

workspacesRouter.get(
  '/',
  requirePermission('workspace:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaces = await prisma.workspace.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          deletedAt: null,
        },
        include: {
          _count: {
            select: { leads: true, conversations: true, agents: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      res.json({ success: true, data: workspaces });
    } catch (err) {
      next(err);
    }
  }
);

workspacesRouter.post(
  '/',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = createWorkspaceSchema.parse(req.body);
      const slug = `${slugify(input.name) || 'workspace'}-${crypto.randomBytes(2).toString('hex')}`;

      const workspace = await prisma.$transaction(async (tx) => {
        await enforcePlanQuota(tx, req.tenant!.organizationId, 'workspaces');
        const created = await tx.workspace.create({
          data: {
            organizationId: req.tenant!.organizationId,
            name: input.name,
            slug,
            timezone: input.timezone,
            defaultLanguage: input.defaultLanguage,
          },
        });

        await tx.pipeline.create({
          data: {
            organizationId: req.tenant!.organizationId,
            workspaceId: created.id,
            name: 'Default Sales Pipeline',
            isDefault: true,
            stages: {
              create: [
                { name: 'New', position: 0, probability: 10, color: '#6B7280' },
                { name: 'Contacted', position: 1, probability: 20, color: '#2563EB' },
                { name: 'Engaged', position: 2, probability: 35, color: '#7C3AED' },
                { name: 'Qualified', position: 3, probability: 50, color: '#0891B2' },
                { name: 'Meeting Booked', position: 4, probability: 65, color: '#D97706' },
                { name: 'Proposal Sent', position: 5, probability: 75, color: '#4F46E5' },
                { name: 'Negotiation', position: 6, probability: 85, color: '#0D9488' },
                { name: 'Won', position: 7, probability: 100, color: '#059669', isWon: true },
                { name: 'Lost', position: 8, probability: 0, color: '#DC2626', isLost: true },
              ],
            },
          },
        });

        return created;
      });

      res.status(201).json({ success: true, data: workspace });
    } catch (err) {
      next(err);
    }
  }
);

workspacesRouter.get(
  '/:id',
  requirePermission('workspace:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspace = await prisma.workspace.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          deletedAt: null,
        },
        include: {
          _count: { select: { leads: true, conversations: true, agents: true } },
        },
      });

      if (!workspace) {
        throw new NotFoundError('Workspace');
      }

      res.json({ success: true, data: workspace });
    } catch (err) {
      next(err);
    }
  }
);

workspacesRouter.patch(
  '/:id',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = updateWorkspaceSchema.parse(req.body);
      const existing = await prisma.workspace.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          deletedAt: null,
        },
      });

      if (!existing) {
        throw new NotFoundError('Workspace');
      }

      const mergedCompanyProfile =
        input.companyProfile &&
        typeof existing.companyProfile === 'object' &&
        existing.companyProfile !== null &&
        !Array.isArray(existing.companyProfile)
          ? {
              ...(existing.companyProfile as Record<string, unknown>),
              ...input.companyProfile,
            }
          : input.companyProfile;

      const updated = await prisma.workspace.update({
        where: { id: existing.id },
        data: {
          ...input,
          ...(mergedCompanyProfile !== undefined ? { companyProfile: mergedCompanyProfile } : {}),
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
