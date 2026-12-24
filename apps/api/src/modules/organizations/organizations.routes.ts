import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { ConflictError, ForbiddenError, NotFoundError, slugify } from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';
import {
  findActiveMembership,
  requireAuth,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { DEFAULT_PIPELINE_STAGES } from '../auth/auth.routes.js';

export const organizationsRouter = Router();

const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(100),
  billingEmail: z.string().email().optional(),
  website: z.string().url().optional(),
});

const updateOrgSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  billingEmail: z.string().email().optional(),
  website: z.string().url().nullable().optional(),
  requireTwoFactor: z.boolean().optional(),
});

organizationsRouter.use(requireAuth);

// These routes check membership themselves (no requireTenantContext), so apply its impersonation lock here.
function assertImpersonationScope(req: AuthenticatedRequest, orgId: string): void {
  const imp = req.auth!.impersonation;
  if (imp && imp.organizationId !== orgId) {
    throw new ForbiddenError('Impersonation session is locked to a single organization');
  }
}

const twoFactorOk = (req: AuthenticatedRequest) =>
  Boolean(req.auth!.twoFactorEnabled || req.auth!.impersonation);

organizationsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const memberships = await prisma.organizationMember.findMany({
      where: {
        userId: req.auth!.userId,
        organization: { deletedAt: null },
        ...(req.auth!.impersonation ? { organizationId: req.auth!.impersonation.organizationId } : {}),
      },
      include: {
        organization: {
          include: {
            workspaces: {
              where: { deletedAt: null },
              select: { id: true, name: true, slug: true, timezone: true },
            },
            _count: { select: { members: true, workspaces: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    res.json({
      success: true,
      data: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        status: m.organization.status,
        billingEmail: m.organization.billingEmail,
        website: m.organization.website,
        role: m.role,
        memberCount: m.organization._count.members,
        workspaceCount: m.organization._count.workspaces,
        workspaces: m.organization.workspaces,
        createdAt: m.organization.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

organizationsRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createOrgSchema.parse(req.body);
    // A new business would be a way around a suspension
    const suspended = await prisma.organizationMember.count({
      where: {
        userId: req.auth!.userId,
        role: 'ORG_OWNER',
        organization: { status: 'SUSPENDED', deletedAt: null },
      },
    });
    if (suspended) {
      throw new ForbiddenError('Your business is suspended, so you can’t create a new one.');
    }
    const slug = `${slugify(input.name) || 'org'}-${crypto.randomBytes(3).toString('hex')}`;

    const org = await prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          name: input.name,
          slug,
          billingEmail: input.billingEmail ?? req.auth!.email,
          website: input.website,
          status: 'TRIAL',
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: created.id,
          userId: req.auth!.userId,
          role: 'ORG_OWNER',
        },
      });

      const workspace = await tx.workspace.create({
        data: {
          organizationId: created.id,
          name: 'Default Workspace',
          slug: 'default',
          timezone: 'UTC',
        },
      });

      await tx.pipeline.create({
        data: {
          organizationId: created.id,
          workspaceId: workspace.id,
          name: 'Default Sales Pipeline',
          isDefault: true,
          stages: { create: DEFAULT_PIPELINE_STAGES },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: created.id,
          userId: req.auth!.userId,
          action: 'ORGANIZATION_CREATED',
          resource: 'Organization',
          resourceId: created.id,
        },
      });

      return created;
    });

    res.status(201).json({ success: true, data: org });
  } catch (err) {
    next(err);
  }
});

organizationsRouter.get('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const orgId = String(req.params.id);
    assertImpersonationScope(req, orgId);
    await findActiveMembership(req.auth!.userId, orgId, twoFactorOk(req));
    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: req.auth!.userId } },
      include: {
        organization: {
          include: {
            workspaces: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
            subscription: { include: { plan: true } },
            _count: { select: { members: true, workspaces: true } },
          },
        },
      },
    });

    if (!membership || membership.organization.deletedAt) {
      throw new ForbiddenError('You do not have access to this organization');
    }

    res.json({
      success: true,
      data: {
        ...membership.organization,
        role: membership.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

organizationsRouter.patch('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const orgId = String(req.params.id);
    assertImpersonationScope(req, orgId);
    const input = updateOrgSchema.parse(req.body);

    const membership = await findActiveMembership(req.auth!.userId, orgId, twoFactorOk(req));

    if (!hasPermission(membership.role, 'org:write')) {
      throw new ForbiddenError('Missing permission: org:write');
    }

    if (input.requireTwoFactor && !req.auth!.twoFactorEnabled) {
      throw new ConflictError('Turn on two-step sign-in for your own account first, or you would lock yourself out.');
    }

    const updated = await prisma.organization.update({
      where: { id: orgId },
      data: input,
    });
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'ORGANIZATION_UPDATED',
        resource: 'Organization',
        resourceId: orgId,
        details: input,
      },
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

organizationsRouter.get('/:id/members', async (req: AuthenticatedRequest, res, next) => {
  try {
    const orgId = String(req.params.id);
    assertImpersonationScope(req, orgId);
    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: req.auth!.userId } },
    });

    if (!membership) {
      throw new ForbiddenError('You do not have access to this organization');
    }
    await findActiveMembership(req.auth!.userId, orgId, twoFactorOk(req));

    const members = await prisma.organizationMember.findMany({
      where: { organizationId: orgId },
      include: {
        user: {
          select: { id: true, email: true, fullName: true, avatarUrl: true, lastLoginAt: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!members.length) {
      throw new NotFoundError('Organization');
    }

    res.json({
      success: true,
      data: members.map((m) => ({
        id: m.id,
        role: m.role,
        joinedAt: m.joinedAt,
        user: m.user,
      })),
    });
  } catch (err) {
    next(err);
  }
});
