import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_ORDER = ['ORG_OWNER', 'AGENCY_ADMIN', 'SALES_MANAGER', 'SALES_REP', 'VIEWER'] as const;

export function roleOutranks(a: string, b: string): boolean {
  const ia = ROLE_ORDER.indexOf(a as (typeof ROLE_ORDER)[number]);
  const ib = ROLE_ORDER.indexOf(b as (typeof ROLE_ORDER)[number]);
  if (ia === -1 || ib === -1) return false;
  return ia < ib;
}

/**
 * Runs a membership change that may remove or demote an owner while holding a row lock on
 * the organization. Concurrent owner-affecting changes in the same org queue behind the
 * lock, so the owner count read inside `fn` is current (READ COMMITTED re-reads per
 * statement). One lock per transaction, scoped to one org: no cross-org blocking, no
 * lock-ordering deadlocks. Read the member inside `fn`, not before.
 */
export async function withOrgOwnershipLock<T>(
  organizationId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  if (!UUID.test(organizationId)) throw new NotFoundError('Organization');
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new NotFoundError('Organization');
    return fn(tx);
  });
}

/** Call inside withOrgOwnershipLock before removing/demoting a member with `currentRole`. */
export async function assertOwnerWouldRemain(
  tx: Prisma.TransactionClient,
  organizationId: string,
  currentRole: string,
  makeError: () => Error
): Promise<void> {
  if (currentRole !== 'ORG_OWNER') return;
  const owners = await tx.organizationMember.count({ where: { organizationId, role: 'ORG_OWNER' } });
  if (owners <= 1) throw makeError();
}

/**
 * Revokes pending invitations sent by a member whenever they leave the org, lose
 * `org:members:manage`, or drop below the invited role rank.
 */
export async function revokeStaleMemberInvitations(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; userId: string; newRole?: string | null }
): Promise<number> {
  const pending = await tx.teamInvitation.findMany({
    where: {
      organizationId: input.organizationId,
      invitedById: input.userId,
      status: 'PENDING',
    },
    select: { id: true, role: true },
  });
  if (pending.length === 0) return 0;

  const canManageMembers = input.newRole
    ? hasPermission(input.newRole, 'org:members:manage')
    : false;
  const toRevoke = pending
    .filter((inv) => !canManageMembers || !input.newRole || roleOutranks(inv.role, input.newRole))
    .map((inv) => inv.id);
  if (toRevoke.length === 0) return 0;

  const res = await tx.teamInvitation.updateMany({
    where: { id: { in: toRevoke }, status: 'PENDING' },
    data: { status: 'REVOKED' },
  });
  return res.count;
}

/**
 * Revokes active organization API keys created by a user who left the organization or
 * no longer holds `apikeys:manage`.
 */
export async function revokeIneligibleMemberApiKeys(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    newRole?: string | null;
    actorUserId?: string;
    reason: string;
  }
): Promise<number> {
  if (input.newRole && hasPermission(input.newRole, 'apikeys:manage')) {
    return 0;
  }
  const now = new Date();
  const res = await tx.aPIKey.updateMany({
    where: {
      organizationId: input.organizationId,
      createdByUserId: input.userId,
      revokedAt: null,
    },
    data: { revokedAt: now },
  });
  if (res.count > 0) {
    await tx.auditLog.create({
      data: {
        organizationId: input.organizationId,
        userId: input.actorUserId ?? input.userId,
        action: 'API_KEY_AUTO_REVOKED',
        resource: 'APIKey',
        details: { targetUserId: input.userId, reason: input.reason, count: res.count },
      },
    });
  }
  return res.count;
}
