import { prisma } from '@neqtra/database';

/** Suspended and closed customers. Nothing may be sent or run for them in the background. */
export async function stoppedOrganizationIds(): Promise<string[]> {
  const orgs = await prisma.organization.findMany({
    where: { OR: [{ status: 'SUSPENDED' }, { deletedAt: { not: null } }] },
    select: { id: true },
  });
  return orgs.map((o) => o.id);
}
