import { prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';

/** Owner and stage IDs come from the client, so both must belong to this customer. */
export async function assertOwnerIsMember(organizationId: string, ownerId: string | null | undefined) {
  if (!ownerId) return;
  const member = await prisma.organizationMember.count({ where: { organizationId, userId: ownerId } });
  if (!member) throw new NotFoundError('Team member');
}
