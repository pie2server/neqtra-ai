import { prisma, type Prisma } from '@neqtra/database';
import { ForbiddenError, NotFoundError, sha256 } from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';

const ORG_ROLES = ['ORG_OWNER', 'AGENCY_ADMIN', 'SALES_MANAGER', 'SALES_REP', 'VIEWER'] as const;
const outranks = (a: string, b: string) =>
  ORG_ROLES.indexOf(a as (typeof ORG_ROLES)[number]) < ORG_ROLES.indexOf(b as (typeof ORG_ROLES)[number]);

/** A pending, unexpired invitation for an available organization, or a 404/403. */
export async function findUsableInvitation(token: string) {
  const invitation = await prisma.teamInvitation.findUnique({
    where: { tokenHash: sha256(token) },
    include: { organization: { select: { id: true, name: true, status: true, deletedAt: true } } },
  });
  if (!invitation || invitation.status !== 'PENDING' || invitation.expiresAt < new Date()) {
    throw new NotFoundError('Valid pending invitation');
  }
  if (!invitation.organization || invitation.organization.deletedAt || invitation.organization.status === 'SUSPENDED') {
    throw new ForbiddenError('Organization is suspended or unavailable');
  }
  return invitation;
}
export type UsableInvitation = Awaited<ReturnType<typeof findUsableInvitation>>;

/**
 * Accepts an invitation for a user inside the org ownership lock: the inviter must still be able to
 * grant the role, and the invitation is claimed atomically. Throws on failure so callers roll back.
 */
export async function acceptInvitationInTx(
  tx: Prisma.TransactionClient,
  invitation: UsableInvitation,
  userId: string
) {
  const inviter = await tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: invitation.organizationId, userId: invitation.invitedById } },
    include: { user: { select: { deletedAt: true } } },
  });
  if (!inviter || inviter.user.deletedAt || !hasPermission(inviter.role, 'org:members:manage') || outranks(invitation.role, inviter.role)) {
    // Outside the caller's transaction, so the revocation sticks even though the caller rolls back.
    await prisma.teamInvitation.updateMany({ where: { id: invitation.id, status: 'PENDING' }, data: { status: 'REVOKED' } });
    throw new ForbiddenError('This invitation is no longer authorized by an active administrator');
  }
  const claimed = await tx.teamInvitation.updateMany({
    where: { id: invitation.id, status: 'PENDING', expiresAt: { gt: new Date() } },
    data: { status: 'ACCEPTED', acceptedAt: new Date() },
  });
  if (claimed.count === 0) throw new NotFoundError('Valid pending invitation');

  const member = await tx.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: invitation.organizationId, userId } },
    update: { role: invitation.role },
    create: { organizationId: invitation.organizationId, userId, role: invitation.role, invitedById: invitation.invitedById },
  });
  await tx.auditLog.create({
    data: {
      organizationId: invitation.organizationId,
      userId,
      action: 'INVITATION_ACCEPTED',
      resource: 'TeamInvitation',
      resourceId: invitation.id,
    },
  });
  return member;
}

/** Invitation fields safe to return to clients (never the token hash). */
export const invitationPublicSelect = {
  id: true,
  email: true,
  role: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  invitedBy: { select: { id: true, fullName: true, email: true } },
} as const;
