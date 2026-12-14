import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@neqtra/database';
import { ForbiddenError, sha256, UnauthorizedError } from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';

export interface ApiKeyContext {
  apiKeyId: string;
  organizationId: string;
  workspaceId?: string;
  scopes: string[];
  name: string;
}

export interface ApiKeyRequest extends Request {
  apiKeyContext?: ApiKeyContext;
}

/**
 * Extracts raw API key from `X-API-Key` header or `Authorization: Bearer <token>`.
 */
function extractRawApiKey(req: Request): string | null {
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith('nq_')) {
      return token;
    }
  }
  return null;
}

/**
 * Authenticates external REST API and MCP clients using workspace/org-scoped API keys.
 */
export async function requireApiKey(
  req: ApiKeyRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawKey = extractRawApiKey(req);
    if (!rawKey) {
      throw new UnauthorizedError('Missing X-API-Key or Bearer nq_live_... token');
    }

    const record = await prisma.aPIKey.findUnique({
      where: { keyHash: sha256(rawKey) },
      include: {
        organization: { select: { id: true, name: true, status: true, deletedAt: true } },
      },
    });

    if (!record || record.revokedAt) {
      throw new UnauthorizedError('Invalid or revoked API key');
    }

    if (record.expiresAt && record.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedError('API key has expired');
    }

    if (!record.organization || record.organization.deletedAt) {
      throw new ForbiddenError('Organization unavailable');
    }

    if (record.organization.status === 'SUSPENDED') {
      throw new ForbiddenError('Organization is suspended');
    }

    if (record.createdByUserId) {
      const [creator, membership] = await Promise.all([
        prisma.user.findFirst({
          where: { id: record.createdByUserId, deletedAt: null },
          select: { id: true },
        }),
        prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: record.organizationId,
              userId: record.createdByUserId,
            },
          },
          select: { role: true },
        }),
      ]);
      if (!creator || !membership || !hasPermission(membership.role, 'apikeys:manage')) {
        await prisma.aPIKey
          .updateMany({
            where: { id: record.id, revokedAt: null },
            data: { revokedAt: new Date() },
          })
          .catch(() => undefined);
        throw new UnauthorizedError('API key creator is no longer authorized in this organization');
      }
    }

    const headerWs = req.headers['x-workspace-id'];
    const queryWs = req.query.workspaceId;
    const requestedWs =
      (typeof headerWs === 'string' && headerWs.trim()) ||
      (typeof queryWs === 'string' && queryWs.trim()) ||
      undefined;

    if (record.workspaceId && requestedWs && requestedWs !== record.workspaceId) {
      throw new ForbiddenError('API key is locked to a different workspace');
    }

    let resolvedWorkspaceId = record.workspaceId ?? undefined;
    if (requestedWs) {
      const ws = await prisma.workspace.findFirst({
        where: { id: requestedWs, organizationId: record.organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!ws) {
        throw new ForbiddenError('Requested workspace does not belong to this organization');
      }
      resolvedWorkspaceId = ws.id;
    }

    prisma.aPIKey
      .update({
        where: { id: record.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);

    req.apiKeyContext = {
      apiKeyId: record.id,
      organizationId: record.organizationId,
      workspaceId: resolvedWorkspaceId,
      scopes: record.scopes ?? [],
      name: record.name,
    };

    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Checks whether an API key permits the requested scope (allowing wildcard `*`).
 */
export function hasApiKeyScope(scopes: string[], requiredScope: string): boolean {
  if (!scopes || scopes.length === 0) return false;
  if (scopes.includes('*')) return true;
  if (scopes.includes(requiredScope)) return true;
  const [domain] = requiredScope.split(':');
  return Boolean(domain && scopes.includes(`${domain}:*`));
}

export function requireApiKeyScope(requiredScope: string) {
  return (req: ApiKeyRequest, _res: Response, next: NextFunction): void => {
    if (!req.apiKeyContext) {
      next(new UnauthorizedError('API key context missing'));
      return;
    }
    if (!hasApiKeyScope(req.apiKeyContext.scopes, requiredScope)) {
      next(new ForbiddenError(`API key lacks required scope: ${requiredScope}`));
      return;
    }
    next();
  };
}
