import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import {
  ConflictError,
  UnauthorizedError,
  hashPassword,
  sha256,
  slugify,
  verifyPassword,
} from '@neqtra/shared';
import { hasAdminPermission } from '@neqtra/types';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../lib/jwt.js';
import { requireAuth, type AuthenticatedRequest } from '../../middleware/auth.js';
import {
  evaluateFeatureFlag,
  resolveEffectiveAppExperience,
} from '../studio/experience-resolver.js';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password is too long'),
  fullName: z.string().trim().min(2).max(100),
  organizationName: z.string().trim().min(2).max(100).optional(),
  workspaceName: z.string().trim().min(2).max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

export const DEFAULT_PIPELINE_STAGES = [
  { name: 'New', position: 0, probability: 10, color: '#6B7280', isWon: false, isLost: false },
  { name: 'Contacted', position: 1, probability: 20, color: '#2563EB', isWon: false, isLost: false },
  { name: 'Engaged', position: 2, probability: 35, color: '#7C3AED', isWon: false, isLost: false },
  { name: 'Qualified', position: 3, probability: 50, color: '#0891B2', isWon: false, isLost: false },
  { name: 'Meeting Booked', position: 4, probability: 65, color: '#D97706', isWon: false, isLost: false },
  { name: 'Proposal Sent', position: 5, probability: 75, color: '#4F46E5', isWon: false, isLost: false },
  { name: 'Negotiation', position: 6, probability: 85, color: '#0D9488', isWon: false, isLost: false },
  { name: 'Won', position: 7, probability: 100, color: '#059669', isWon: true, isLost: false },
  { name: 'Lost', position: 8, probability: 0, color: '#DC2626', isWon: false, isLost: true },
];

async function buildAuthUserDTO(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      avatarUrl: true,
      isPlatformAdmin: true,
      adminPermissions: true,
      memberships: {
        where: { organization: { deletedAt: null } },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              workspaces: {
                where: { deletedAt: null },
                orderBy: { createdAt: 'asc' },
                select: { id: true, name: true, slug: true, timezone: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    isPlatformAdmin: user.isPlatformAdmin,
    adminPermissions: user.adminPermissions,
    organizations: user.memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      role: m.role,
      status: m.organization.status,
      workspaces: m.organization.workspaces,
    })),
  };
}

async function mintSessionTokens(
  db: Prisma.TransactionClient | typeof prisma,
  user: { id: string; email: string; isPlatformAdmin: boolean },
  meta: { userAgent?: string; ipAddress?: string },
  familyId?: string
) {
  const jti = crypto.randomUUID();
  const activeFamilyId = familyId ?? crypto.randomUUID();
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    isPlatformAdmin: user.isPlatformAdmin,
  });
  const refreshToken = signRefreshToken({ sub: user.id, jti });

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const row = await db.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId: activeFamilyId,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
      expiresAt,
    },
    select: { id: true },
  });

  return { accessToken, refreshToken, refreshRowId: row.id, familyId: activeFamilyId };
}

async function issueSessionTokens(
  user: { id: string; email: string; isPlatformAdmin: boolean },
  meta: { userAgent?: string; ipAddress?: string }
) {
  const { accessToken, refreshToken } = await mintSessionTokens(prisma, user, meta);
  return { accessToken, refreshToken };
}

authRouter.post('/register', async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);

    const signupSetting = await prisma.platformSetting.findUnique({
      where: { key: 'signups_enabled' },
    });
    if (signupSetting && signupSetting.value === false) {
      throw new ConflictError('New organization signups are temporarily paused by administrator');
    }

    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await hashPassword(input.password);
    const orgName = input.organizationName ?? `${input.fullName}'s Organization`;
    const baseSlug = slugify(orgName) || 'org';
    const uniqueSlug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
    const workspaceName = input.workspaceName ?? 'Primary Sales Workspace';

    const starterPlan = await prisma.plan.findUnique({ where: { code: 'starter' } });

    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          lastLoginAt: new Date(),
        },
      });

      const org = await tx.organization.create({
        data: {
          name: orgName,
          slug: uniqueSlug,
          billingEmail: input.email,
          status: 'TRIAL',
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'ORG_OWNER',
        },
      });

      const workspace = await tx.workspace.create({
        data: {
          organizationId: org.id,
          name: workspaceName,
          slug: slugify(workspaceName) || 'primary',
          timezone: 'UTC',
        },
      });

      await tx.pipeline.create({
        data: {
          organizationId: org.id,
          workspaceId: workspace.id,
          name: 'Default Sales Pipeline',
          isDefault: true,
          stages: {
            create: DEFAULT_PIPELINE_STAGES,
          },
        },
      });

      if (starterPlan) {
        await tx.subscription.create({
          data: {
            organizationId: org.id,
            planId: starterPlan.id,
            status: 'TRIALING',
            creditsRemaining: starterPlan.monthlyAiCredits,
            currentPeriodEnd: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          action: 'USER_REGISTERED',
          resource: 'User',
          resourceId: user.id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      });

      return user;
    });

    const tokens = await issueSessionTokens(createdUser, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    const userDto = await buildAuthUserDTO(createdUser.id);

    res.status(201).json({
      success: true,
      data: {
        user: userDto,
        ...tokens,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const user = await prisma.user.findFirst({
      where: { email: input.email, deletedAt: null },
    });

    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new UnauthorizedError('Invalid email or password');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await issueSessionTokens(user, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    const userDto = await buildAuthUserDTO(user.id);

    res.json({
      success: true,
      data: {
        user: userDto,
        ...tokens,
      },
    });
  } catch (err) {
    next(err);
  }
});

async function revokeCompromisedRefreshFamily(input: {
  storedId: string;
  userId: string;
  familyId: string | null;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  const now = new Date();
  await prisma.refreshToken.updateMany({
    where: input.familyId
      ? { familyId: input.familyId, revokedAt: null }
      : { userId: input.userId, familyId: null, revokedAt: null },
    data: { revokedAt: now },
  });
  await prisma.auditLog
    .create({
      data: {
        userId: input.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resource: 'RefreshToken',
        resourceId: input.storedId,
        details: { familyId: input.familyId },
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
    })
    .catch(() => {});
}

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = refreshSchema.parse(req.body);
    const payload = verifyRefreshToken(refreshToken);
    const tokenHash = sha256(refreshToken);

    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) {
      throw new UnauthorizedError('Refresh token is invalid or expired');
    }

    const user = await prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null },
      select: { id: true, email: true, isPlatformAdmin: true, sessionsRevokedAt: true },
    });
    if (!user || (user.sessionsRevokedAt && stored.createdAt <= user.sessionsRevokedAt)) {
      throw new UnauthorizedError('Refresh token is invalid or expired');
    }

    if (stored.revokedAt) {
      await revokeCompromisedRefreshFamily({
        storedId: stored.id,
        userId: user.id,
        familyId: stored.familyId,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new UnauthorizedError('Refresh token reuse detected; session revoked');
    }

    if (stored.expiresAt < new Date()) {
      throw new UnauthorizedError('Refresh token is invalid or expired');
    }

    const rotation = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const familyId = stored.familyId ?? crypto.randomUUID();
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (claimed.count === 0) {
        return { reused: true as const };
      }

      const next = await mintSessionTokens(
        tx,
        user,
        { userAgent: req.headers['user-agent'], ipAddress: req.ip },
        familyId
      );
      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { replacedById: next.refreshRowId },
      });

      return {
        reused: false as const,
        tokens: { accessToken: next.accessToken, refreshToken: next.refreshToken },
      };
    });

    if (rotation.reused) {
      await revokeCompromisedRefreshFamily({
        storedId: stored.id,
        userId: user.id,
        familyId: stored.familyId,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new UnauthorizedError('Refresh token reuse detected; session revoked');
    }

    res.json({
      success: true,
      data: rotation.tokens,
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      next(err);
      return;
    }
    next(new UnauthorizedError('Invalid refresh token'));
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const body = z.object({ refreshToken: z.string().optional() }).parse(req.body ?? {});
    if (body.refreshToken) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: sha256(body.refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    res.json({ success: true, data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userDto = await buildAuthUserDTO(req.auth!.userId);
    res.json({
      success: true,
      data: {
        user: {
          ...userDto,
          isPlatformAdmin: req.auth!.isPlatformAdmin,
          adminPermissions: req.auth!.adminPermissions,
          impersonation: req.auth!.impersonation ?? null,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/impersonation/end', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const imp = req.auth?.impersonation;
    if (!imp) {
      res.json({ success: true, data: { ended: false } });
      return;
    }
    await prisma.impersonationSession.updateMany({
      where: { id: imp.sessionId, endedAt: null },
      data: { endedAt: new Date() },
    });
    await prisma.auditLog.create({
      data: {
        organizationId: imp.organizationId,
        userId: imp.adminUserId,
        action: 'ADMIN_IMPERSONATION_ENDED',
        resource: 'ImpersonationSession',
        resourceId: imp.sessionId,
        details: { targetUserId: imp.targetUserId, endedBy: 'session_exit' },
      },
    });
    res.json({ success: true, data: { ended: true, sessionId: imp.sessionId } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/runtime', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const orgIdHeader = req.headers['x-organization-id'];
    const requestedOrgId =
      typeof orgIdHeader === 'string' && orgIdHeader.trim() ? orgIdHeader.trim() : null;

    let organization: {
      id: string;
      name: string;
      slug: string;
      status: string;
      subscription: {
        status: string;
        creditsRemaining: number;
        planId: string;
        plan: { name: string; code: string; features: unknown };
      } | null;
    } | null = null;

    // Same scope rules as tenant access: real membership only, impersonation locked to its org.
    // Suspended orgs are still returned to members so the UI can show the suspension banner.
    const impersonationOrgId = req.auth!.impersonation?.organizationId;
    if (requestedOrgId && (!impersonationOrgId || impersonationOrgId === requestedOrgId)) {
      const membership = await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId: requestedOrgId, userId: req.auth!.userId },
        },
        select: { id: true },
      });

      if (membership) {
        organization = await prisma.organization.findFirst({
          where: { id: requestedOrgId, deletedAt: null },
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            subscription: {
              select: {
                status: true,
                creditsRemaining: true,
                planId: true,
                plan: { select: { name: true, code: true, features: true } },
              },
            },
          },
        });
      }
    }

    const [globalFlags, orgFlags] = await Promise.all([
      prisma.featureFlag.findMany({ where: { organizationId: null } }),
      organization
        ? prisma.featureFlag.findMany({ where: { organizationId: organization.id } })
        : Promise.resolve([]),
    ]);

    const planCode = organization?.subscription?.plan.code ?? null;
    const flags: Record<
      string,
      { enabled: boolean; description: string | null; scope: 'global' | 'organization' }
    > = {};
    for (const f of globalFlags) {
      flags[f.key] = {
        enabled: evaluateFeatureFlag(f, { organizationId: organization?.id, planCode }),
        description: f.description,
        scope: 'global',
      };
    }
    for (const f of orgFlags) {
      flags[f.key] = {
        enabled: evaluateFeatureFlag(f, { organizationId: organization?.id, planCode }),
        description: f.description,
        scope: 'organization',
      };
    }

    const rawPreviewId =
      typeof req.query.previewVersionId === 'string' && req.query.previewVersionId.trim()
        ? req.query.previewVersionId.trim()
        : null;
    const canPreview =
      Boolean(rawPreviewId) &&
      !req.auth!.impersonation &&
      hasAdminPermission(req.auth!.isPlatformAdmin, req.auth!.adminPermissions, 'admin:studio:read');

    const effectiveExperience = await resolveEffectiveAppExperience({
      organizationId: organization?.id ?? null,
      planId: organization?.subscription?.planId ?? null,
      planCode,
      planFeatures: (organization?.subscription?.plan.features as Record<string, boolean>) ?? {},
      previewVersionId: canPreview ? rawPreviewId : null,
    });

    res.json({
      success: true,
      data: {
        flags,
        effectiveExperience,
        organization: organization
          ? {
              id: organization.id,
              name: organization.name,
              slug: organization.slug,
              status: organization.status,
              planName: organization.subscription?.plan.name ?? null,
              planCode: organization.subscription?.plan.code ?? null,
              subscriptionStatus: organization.subscription?.status ?? null,
              creditsRemaining: organization.subscription?.creditsRemaining ?? null,
            }
          : null,
      },
    });
  } catch (err) {
    next(err);
  }
});
