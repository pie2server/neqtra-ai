import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, type Prisma, type User } from '@neqtra/database';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
  hashPassword,
  sha256,
  slugify,
  verifyPassword,
} from '@neqtra/shared';
import { hasAdminPermission } from '@neqtra/types';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env.js';
import { clearSignInAttempts, takeSignInAttempt } from '../../lib/attempts.js';
import {
  signAccessToken,
  signRefreshToken,
  signTwoFactorToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../lib/jwt.js';
import { passwordProblem } from '../../lib/password-policy.js';
import { sendPasswordReset } from '../../lib/password-reset.js';
import { getTrialDefaults } from '../../lib/platform-settings.js';
import { acceptInvitationInTx, findUsableInvitation } from '../../lib/invitations.js';
import { withOrgOwnershipLock } from '../../lib/org-ownership.js';
import { denyAccessToken, denySession } from '../../lib/session-denylist.js';
import { isAdminTwoFactorRequired, requireAuth, type AuthenticatedRequest } from '../../middleware/auth.js';
import { noticeNewDevice, sendEmailVerification, sendSecurityNotice } from './account-emails.js';
import { logger } from '../../lib/logger.js';
import {
  evaluateFeatureFlag,
  resolveEffectiveAppExperience,
} from '../studio/experience-resolver.js';

export const authRouter = Router();

/** Password reset endpoints: 10 requests per 15 minutes per IP, on top of the general auth limit. */
const forgotLimiter =
  process.env.NODE_ENV === 'test'
    ? (_req: unknown, _res: unknown, next: () => void) => next()
    : rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });

const newPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long');

const registerSchema = z
  .object({
    email: z.string().trim().email().toLowerCase(),
    password: newPassword,
    fullName: z.string().trim().min(2).max(100),
    organizationName: z.string().trim().min(2).max(100).optional(),
    workspaceName: z.string().trim().min(2).max(100).optional(),
    /** D2: joining an existing organization from an invite link instead of creating one. */
    inviteToken: z.string().min(10).max(200).optional(),
  })
  .superRefine((v, ctx) => {
    const problem = passwordProblem(v.password, v.email);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password'], message: problem });
  });

/** Same rule as register, raised as a field error on the given path. */
function assertPasswordAcceptable(password: string, email: string, field: string) {
  const problem = passwordProblem(password, email);
  if (problem) throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: [field], message: problem }]);
}


const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === 'admin' ? 'admin@neqtra.ai' : v))
    .pipe(z.string().email()),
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

export async function buildAuthUserDTO(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      avatarUrl: true,
      jobTitle: true,
      phone: true,
      isPlatformAdmin: true,
      adminPermissions: true,
      emailVerified: true,
      twoFactorEnabledAt: true,
      memberships: {
        where: { organization: { deletedAt: null } },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              requireTwoFactor: true,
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
    jobTitle: user.jobTitle,
    phone: user.phone,
    isPlatformAdmin: user.isPlatformAdmin,
    adminPermissions: user.adminPermissions,
    emailVerified: user.emailVerified,
    twoFactorEnabled: Boolean(user.twoFactorEnabledAt),
    ...(user.isPlatformAdmin ? { adminTwoFactorRequired: await isAdminTwoFactorRequired() } : {}),
    organizations: user.memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      role: m.role,
      status: m.organization.status,
      requireTwoFactor: m.organization.requireTwoFactor,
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
    sid: activeFamilyId,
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

    if (input.inviteToken) {
      const invitation = await findUsableInvitation(input.inviteToken);
      if (invitation.email.toLowerCase() !== input.email) {
        throw new ForbiddenError('This invitation was issued for a different email address');
      }
      if (await prisma.user.findUnique({ where: { email: input.email } })) {
        throw new ConflictError('An account with this email already exists. Sign in to accept the invitation.');
      }
      const passwordHash = await hashPassword(input.password);
      // User and membership are created together: a failed acceptance leaves no orphan account.
      const invitedUser = await withOrgOwnershipLock(invitation.organizationId, async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            fullName: input.fullName,
            lastLoginAt: new Date(),
            // The invitation reached them at this address
            emailVerified: true,
          },
        });
        await acceptInvitationInTx(tx, invitation, user.id);
        return user;
      });
      const tokens = await issueSessionTokens(invitedUser, { userAgent: req.headers['user-agent'], ipAddress: req.ip });
      res.status(201).json({ success: true, data: { user: await buildAuthUserDTO(invitedUser.id), ...tokens } });
      return;
    }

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

    const trial = await getTrialDefaults();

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

      if (trial.plan) {
        await tx.subscription.create({
          data: {
            organizationId: org.id,
            planId: trial.plan.id,
            status: 'TRIALING',
            creditsRemaining: trial.credits,
            currentPeriodEnd: trial.periodEnd,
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

    sendEmailVerification(createdUser).catch((err) =>
      logger.error({ err: (err as Error).message }, 'verify_email.failed')
    );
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

const noAccountHash = hashPassword(crypto.randomUUID());

authRouter.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    await takeSignInAttempt(input.email);
    const user = await prisma.user.findFirst({
      where: { email: input.email, deletedAt: null },
    });

    // Without an account the password is still hashed, so the time taken doesn't tell who has one
    const passwordIsRight = await verifyPassword(input.password, user?.passwordHash ?? (await noAccountHash));
    if (!user || !passwordIsRight) {
      if (user) {
        await prisma.auditLog.create({
          data: {
            userId: user.id,
            action: 'SIGN_IN_FAILED',
            resource: 'User',
            resourceId: user.id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          },
        });
      }
      throw new UnauthorizedError('Invalid email or password');
    }

    if (user.twoFactorEnabledAt) {
      res.json({ success: true, data: { twoFactorRequired: true, token: signTwoFactorToken(user.id) } });
      return;
    }
    res.json({ success: true, data: await finishSignIn(user, req) });
  } catch (err) {
    next(err);
  }
});

/** The password, and the code if there is one, were right: opens the session. */
export async function finishSignIn(user: User, req: Request) {
  const meta = { userAgent: req.headers['user-agent'], ipAddress: req.ip };
  await clearSignInAttempts(user.email);
  await noticeNewDevice(user, meta);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const tokens = await issueSessionTokens(user, meta);
  await prisma.auditLog.create({
    data: { userId: user.id, action: 'SIGNED_IN', resource: 'User', resourceId: user.id, ...meta },
  });
  return { user: await buildAuthUserDTO(user.id), ...tokens };
}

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
    // D5: this access token stops working now, not when it expires. Other devices keep theirs.
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      try {
        const payload = verifyAccessToken(header.slice(7).trim());
        if (payload.jti) await denyAccessToken(payload.jti, payload.exp);
        // The whole session, so an older token of this device doesn't outlive it either
        if (payload.sid && !payload.impersonation) {
          await denySession(payload.sid);
          await prisma.refreshToken.updateMany({
            where: { userId: payload.sub, familyId: payload.sid, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
      } catch {
        // An invalid or expired token needs no denying.
      }
    }
    res.json({ success: true, data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/password/forgot — always the same answer, whether or not the email has an account.
 * The reset link goes to the dev mailbox outside production (no real email is sent).
 */
authRouter.post('/password/forgot', forgotLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().trim().email().toLowerCase() }).parse(req.body ?? {});
    const user = await prisma.user.findFirst({ where: { email, deletedAt: null }, select: { id: true, email: true } });
    if (user) {
      await sendPasswordReset(user);
    }
    res.json({ success: true, data: { message: 'If an account exists for that email, a reset link has been sent.' } });
  } catch (err) {
    next(err);
  }
});

/** POST /auth/password/reset — single-use, 30-minute token; ends every session of the account. */
authRouter.post('/password/reset', forgotLimiter, async (req, res, next) => {
  try {
    const input = z.object({ token: z.string().min(20).max(200), password: newPassword }).parse(req.body ?? {});
    const invalid = () => new AppError(400, 'INVALID_RESET_TOKEN', 'This reset link is invalid or has expired. Request a new one.');
    const row = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(input.token) },
      include: { user: { select: { id: true, email: true, deletedAt: true } } },
    });
    if (!row || row.usedAt || row.expiresAt <= new Date() || row.user.deletedAt) throw invalid();
    // Checked before the token is spent, so a refused password does not burn the link.
    assertPasswordAcceptable(input.password, row.user.email, 'password');
    const passwordHash = await hashPassword(input.password);
    const now = new Date();
    const done = await prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (claimed.count !== 1) return false;
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash, sessionsRevokedAt: now, emailVerified: true } });
      await tx.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: now } });
      return true;
    });
    if (!done) throw invalid();
    await clearSignInAttempts(row.user.email);
    sendSecurityNotice(row.user, 'Your Neqtra password was changed', 'The password of your Neqtra account was reset.');
    res.json({ success: true, data: { passwordReset: true } });
  } catch (err) {
    next(err);
  }
});

/** POST /auth/password/change — needs the current password; ends other sessions, keeps this one. */
authRouter.post('/password/change', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({ currentPassword: z.string().min(1), newPassword }).parse(req.body ?? {});
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } });
    await takeSignInAttempt(user.email);
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new AppError(400, 'CURRENT_PASSWORD_INCORRECT', 'The current password is incorrect.');
    }
    assertPasswordAcceptable(input.newPassword, user.email, 'newPassword');
    if (await verifyPassword(input.newPassword, user.passwordHash)) {
      throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ['newPassword'], message: 'Choose a password you have not used here.' }]);
    }
    const passwordHash = await hashPassword(input.newPassword);
    const now = new Date();
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash, sessionsRevokedAt: now } }),
      prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } }),
    ]);
    await clearSignInAttempts(user.email);
    sendSecurityNotice(user, 'Your Neqtra password was changed', 'The password of your Neqtra account was changed.');
    // Issued after the revocation time, so this device stays signed in.
    const tokens = await issueSessionTokens(user, { userAgent: req.headers['user-agent'], ipAddress: req.ip });
    res.json({ success: true, data: { passwordChanged: true, ...tokens } });
  } catch (err) {
    next(err);
  }
});

/** These end up in emails to customers, so they can't hold line breaks. */
const profileLine = z
  .string()
  .trim()
  .regex(/^[^\r\n<>]*$/, 'Use plain text on one line');

authRouter.patch('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        fullName: profileLine.min(2).max(100),
        jobTitle: profileLine.max(80).nullable(),
        phone: z
          .string()
          .trim()
          .regex(/^\+?[\d\s().-]{6,25}$/, 'Enter a phone number like +91 98765 43210')
          .nullable(),
      })
      .partial()
      .parse(req.body);
    await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { ...input, ...(input.jobTitle === '' ? { jobTitle: null } : {}) },
    });
    res.json({ success: true, data: { user: await buildAuthUserDTO(req.auth!.userId) } });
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

    const [maintenance, globalFlags, orgFlags] = await Promise.all([
      prisma.platformSetting.findUnique({ where: { key: 'maintenance_mode' } }),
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

    // Platform Settings has its own maintenance switch; either one turns the banner on.
    if (maintenance?.value === true) {
      flags.maintenance_mode = {
        enabled: true,
        description: flags.maintenance_mode?.description ?? null,
        scope: 'global',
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
