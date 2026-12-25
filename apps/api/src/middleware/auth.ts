import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@neqtra/database';
import { AppError, ForbiddenError, UnauthorizedError } from '@neqtra/shared';
import {
  hasAdminPermission,
  hasPermission,
  type AdminPermission,
  type AuthImpersonationDTO,
  type OrganizationRole,
  type Permission,
} from '@neqtra/types';
import { verifyAccessToken } from '../lib/jwt.js';
import { isAccessTokenDenied } from '../lib/session-denylist.js';
import { logger } from '../lib/logger.js';
import { isImpersonationRequestAllowed } from './impersonation-policy.js';

export interface AuthenticatedRequest extends Request {
  auth?: {
    userId: string;
    email: string;
    isPlatformAdmin: boolean;
    adminPermissions: string[];
    impersonation?: AuthImpersonationDTO | null;
    /** The signed-in device, on tokens issued since devices can be listed. */
    sessionId?: string;
    twoFactorEnabled?: boolean;
  };
  tenant?: {
    organizationId: string;
    workspaceId?: string;
    role: OrganizationRole;
  };
}

type AuthContext = NonNullable<AuthenticatedRequest['auth']>;
type TenantContext = NonNullable<AuthenticatedRequest['tenant']>;

/**
 * Verifies an access token against the database: user active, sessions not revoked,
 * impersonation session (if any) still active. Shared by requireAuth and the SSE stream.
 */
export async function resolveAuthContext(token: string): Promise<AuthContext> {
  let payload: ReturnType<typeof verifyAccessToken> & { iat?: number };
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new UnauthorizedError('Invalid or expired authentication token');
  }
  if (payload.jti && (await isAccessTokenDenied(payload.jti, payload.sid))) {
    throw new UnauthorizedError('Session has ended');
  }

  const user = await prisma.user.findFirst({
    where: { id: payload.sub, deletedAt: null },
    select: {
      id: true,
      email: true,
      isPlatformAdmin: true,
      adminPermissions: true,
      sessionsRevokedAt: true,
      twoFactorEnabledAt: true,
    },
  });

  if (!user) {
    throw new UnauthorizedError('Account not found or deactivated');
  }

  // Tokens issued before an admin "revoke sessions" are dead. Tokens without iatMs fall back
  // to iat (seconds), which rounds down, so same-second legacy tokens are rejected conservatively.
  const issuedAtMs = payload.iatMs ?? (payload.iat ?? 0) * 1000;
  if (user.sessionsRevokedAt && issuedAtMs < user.sessionsRevokedAt.getTime()) {
    throw new UnauthorizedError('Session has been revoked');
  }

  let impersonation: AuthImpersonationDTO | null = null;
  if (payload.impersonation) {
    const sess = await prisma.impersonationSession.findFirst({
      where: {
        id: payload.impersonation.sessionId,
        targetUserId: user.id,
        organizationId: payload.impersonation.organizationId,
        endedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        organization: { select: { id: true, name: true, deletedAt: true } },
        adminUser: {
          select: { deletedAt: true, isPlatformAdmin: true, adminPermissions: true, sessionsRevokedAt: true },
        },
      },
    });
    if (!sess || sess.organization.deletedAt) {
      throw new UnauthorizedError('Impersonation session expired or revoked');
    }
    // The session lives only as long as its initiating admin keeps the right to start it.
    const admin = sess.adminUser;
    if (
      admin.deletedAt ||
      !hasAdminPermission(admin.isPlatformAdmin, admin.adminPermissions, 'admin:impersonate') ||
      (admin.sessionsRevokedAt && admin.sessionsRevokedAt.getTime() > sess.createdAt.getTime())
    ) {
      throw new UnauthorizedError('Impersonation session expired or revoked');
    }
    impersonation = {
      sessionId: sess.id,
      adminUserId: sess.adminUserId,
      targetUserId: user.id,
      targetEmail: user.email,
      organizationId: sess.organizationId,
      organizationName: sess.organization.name,
      reason: sess.reason,
      expiresAt: sess.expiresAt.toISOString(),
    };
  }

  return {
    userId: user.id,
    email: user.email,
    // Explicitly strip Super Admin powers whenever operating inside a customer impersonation session
    isPlatformAdmin: impersonation ? false : user.isPlatformAdmin,
    adminPermissions: impersonation ? [] : user.adminPermissions,
    impersonation,
    sessionId: payload.sid,
    twoFactorEnabled: Boolean(user.twoFactorEnabledAt),
  };
}

/** The customer, or the platform for its admins, can demand two-step sign-in. */
function twoFactorNeeded(): AppError {
  return new AppError(403, 'TWO_FACTOR_REQUIRED', 'Turn on two-step sign-in in your account settings to continue.');
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      throw new UnauthorizedError('Missing Bearer authentication token');
    }

    req.auth = await resolveAuthContext(token);
    if (req.auth.impersonation) {
      const path = (req.baseUrl + req.path) || req.originalUrl.split('?')[0];
      const allowed = isImpersonationRequestAllowed(req.method, path);
      if (!allowed || (req.method !== 'GET' && req.method !== 'HEAD')) {
        auditImpersonatedRequest(req, res, req.auth, allowed);
      }
      if (!allowed) {
        next(
          new ForbiddenError(
            'This action is not available during support impersonation (see impersonation policy)'
          )
        );
        return;
      }
    }

    next();
  } catch (err) {
    // A database outage must not look like an expired session, which would sign people out.
    next(err);
  }
}

/**
 * The one check for getting into a business: you belong to it and it isn't suspended. Platform
 * admins get no exception, so customers' data stays private from them too.
 */
export async function findActiveMembership(userId: string, organizationId: string, twoFactorEnabled = true) {
  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: { organization: { select: { status: true, deletedAt: true, requireTwoFactor: true } } },
  });
  if (!membership || membership.organization.deletedAt) {
    throw new ForbiddenError('You do not have access to this organization');
  }
  if (membership.organization.status === 'SUSPENDED') {
    throw new ForbiddenError('Organization is suspended');
  }
  if (membership.organization.requireTwoFactor && !twoFactorEnabled) throw twoFactorNeeded();
  return membership;
}

/**
 * Attributes every write (and every blocked request) made under impersonation to the real
 * admin. Uses 'close', which also fires when the client aborts mid-request.
 */
function auditImpersonatedRequest(
  req: Request,
  res: Response,
  auth: AuthContext,
  allowed: boolean
): void {
  const imp = auth.impersonation!;
  res.on('close', () => {
    prisma.auditLog
      .create({
        data: {
          organizationId: imp.organizationId,
          userId: imp.adminUserId,
          action: 'ADMIN_IMPERSONATION_REQUEST',
          resource: 'ImpersonationSession',
          resourceId: imp.sessionId,
          details: {
            method: req.method,
            path: req.originalUrl.split('?')[0],
            statusCode: res.statusCode,
            completed: res.writableFinished,
            blockedByPolicy: !allowed,
            targetUserId: imp.targetUserId,
          },
          ipAddress: req.ip,
        },
      })
      .catch((err) => logger.error({ err, sessionId: imp.sessionId }, 'Failed to write impersonation audit log'));
  });
}

/**
 * Tenant access requires an active membership of an existing, non-suspended organization.
 * Being a platform admin grants nothing here. Impersonation is locked to its session's org.
 */
export async function resolveTenantContext(
  auth: AuthContext,
  organizationId: string | undefined,
  workspaceId: string | undefined
): Promise<TenantContext> {
  if (!organizationId) {
    throw new ForbiddenError('Missing X-Organization-Id tenant context header');
  }

  if (auth.impersonation && organizationId !== auth.impersonation.organizationId) {
    throw new ForbiddenError('Impersonation session is locked to a single organization');
  }

  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId: auth.userId } },
    include: { organization: { select: { status: true, deletedAt: true, requireTwoFactor: true } } },
  });

  if (!membership || membership.organization.deletedAt) {
    throw new ForbiddenError('You do not have access to this organization');
  }

  if (membership.organization.status === 'SUSPENDED') {
    throw new ForbiddenError('Organization is suspended');
  }
  if (membership.organization.requireTwoFactor && !auth.twoFactorEnabled && !auth.impersonation) {
    throw twoFactorNeeded();
  }

  if (workspaceId) {
    const workspace = await prisma.workspace.findFirst({
      where: { id: workspaceId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!workspace) {
      throw new ForbiddenError('Workspace does not belong to the active organization');
    }
  }

  return { organizationId, workspaceId, role: membership.role as OrganizationRole };
}

export async function requireTenantContext(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.auth) {
      throw new UnauthorizedError();
    }

    const orgIdHeader = req.headers['x-organization-id'];
    const workspaceIdHeader = req.headers['x-workspace-id'];
    const organizationId =
      (typeof orgIdHeader === 'string' && orgIdHeader.trim()) ||
      (typeof req.params.orgId === 'string' && req.params.orgId.trim()) ||
      undefined;
    const workspaceId =
      (typeof workspaceIdHeader === 'string' && workspaceIdHeader.trim()) ||
      (typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()) ||
      undefined;

    req.tenant = await resolveTenantContext(req.auth, organizationId, workspaceId);
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: Permission) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.auth || !req.tenant) {
      next(new UnauthorizedError('Tenant authentication context required'));
      return;
    }

    const allowed = hasPermission(req.tenant.role, permission);
    if (!allowed) {
      next(new ForbiddenError(`Missing required permission: ${permission}`));
      return;
    }

    next();
  };
}

export async function isAdminTwoFactorRequired(): Promise<boolean> {
  const rule = await prisma.platformSetting.findUnique({ where: { key: 'admin_two_factor_required' } });
  return rule?.value === true;
}

export async function requirePlatformAdmin(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (req.auth?.impersonation) {
    next(new ForbiddenError('Super Admin endpoints are disabled during support impersonation'));
    return;
  }
  if (!req.auth?.isPlatformAdmin) {
    next(new ForbiddenError('Platform Super Admin access required'));
    return;
  }
  try {
    if (!req.auth.twoFactorEnabled && (await isAdminTwoFactorRequired())) throw twoFactorNeeded();
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdminPermission(permission: AdminPermission) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (req.auth?.impersonation || !req.auth?.isPlatformAdmin) {
      next(new ForbiddenError('Platform Super Admin access required'));
      return;
    }
    if (!hasAdminPermission(req.auth.isPlatformAdmin, req.auth.adminPermissions, permission)) {
      next(new ForbiddenError(`Missing required admin permission: ${permission}`));
      return;
    }
    next();
  };
}

export function rejectDuringImpersonation(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  if (req.auth?.impersonation) {
    next(
      new ForbiddenError(
        'High-risk billing, credential, and security mutations are blocked during customer impersonation'
      )
    );
    return;
  }
  next();
}
