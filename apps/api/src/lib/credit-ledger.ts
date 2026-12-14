import type { Prisma } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';

/**
 * Applies an admin credit balance change under a row lock on the tenant's Subscription and
 * records it in AdminCreditAdjustment, so the ledger and the balance always move together.
 * Concurrent adjustments and AI credit deductions (atomic `decrement` updates) queue on the
 * same row lock, so no update is lost. Must run inside `prisma.$transaction`.
 */
export async function applyLedgeredCreditChange(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    adminUserId: string;
    idempotencyKey: string;
    reason: string;
    /** Returns the new balance from the current (locked) balance. */
    nextBalance: (current: number) => number;
  }
) {
  const rows = await tx.$queryRaw<Array<{ id: string; creditsRemaining: number }>>`
    SELECT id, "creditsRemaining" FROM "Subscription"
    WHERE "organizationId" = ${input.organizationId}::uuid
    FOR UPDATE`;
  const sub = rows[0];
  if (!sub) throw new NotFoundError('Organization Subscription');

  const balanceBefore = sub.creditsRemaining;
  const balanceAfter = input.nextBalance(balanceBefore);
  if (!Number.isInteger(balanceAfter) || balanceAfter < 0) {
    throw new AppError(
      400,
      'NEGATIVE_CREDIT_BALANCE',
      `Adjustment would leave negative balance (${balanceAfter}).`
    );
  }

  await tx.subscription.update({ where: { id: sub.id }, data: { creditsRemaining: balanceAfter } });
  const adjustment = await tx.adminCreditAdjustment.create({
    data: {
      organizationId: input.organizationId,
      adminUserId: input.adminUserId,
      idempotencyKey: input.idempotencyKey,
      deltaCredits: balanceAfter - balanceBefore,
      balanceBefore,
      balanceAfter,
      reason: input.reason,
    },
  });
  return { subscriptionId: sub.id, adjustment, balanceBefore, balanceAfter };
}
