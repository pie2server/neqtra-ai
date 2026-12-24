import { prisma, type Contact, type Prisma } from '@neqtra/database';

/**
 * An email is unique in a workspace even after its contact was deleted, so adding that email again
 * brings the deleted contact back. Its opt-out choice is kept.
 */
export async function createContact(data: Prisma.ContactUncheckedCreateInput): Promise<Contact> {
  if (data.email) {
    const deleted = await prisma.contact.findFirst({
      where: { workspaceId: data.workspaceId, email: data.email, deletedAt: { not: null } },
      select: { id: true },
    });
    if (deleted) {
      return prisma.contact.update({ where: { id: deleted.id }, data: { ...data, deletedAt: null } });
    }
  }
  return prisma.contact.create({ data });
}
