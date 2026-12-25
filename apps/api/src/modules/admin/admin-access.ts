import { prisma } from '@neqtra/database';
import { ValidationError } from '@neqtra/shared';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';
import type { AuthenticatedRequest } from '../../middleware/auth.js';

export const adminCan = (req: AuthenticatedRequest, p: AdminPermission): boolean =>
  hasAdminPermission(req.auth!.isPlatformAdmin, req.auth!.adminPermissions, p);

/** Prisma `omit` for Subscription: billing-provider identifiers are billing data, never fetched without admin:billing:read. */
export const subscriptionBillingOmit = (req: AuthenticatedRequest) => {
  const hide = !adminCan(req, 'admin:billing:read');
  return { provider: hide, externalSubId: hide, externalCustomerId: hide };
};

/**
 * Monthly list price of the dollar plans that customers pay for. Plans that an admin gave away
 * (provider MANUAL) count as active subscriptions but bring in nothing.
 */
export async function estimatedMrr(): Promise<{ mrrCents: number; activeSubscriptions: number }> {
  const [plans, activeSubscriptions] = await Promise.all([
    prisma.plan.findMany({
      where: { currency: 'USD' },
      select: {
        monthlyPriceCents: true,
        yearlyPriceCents: true,
        subscriptions: {
          where: { status: 'ACTIVE', provider: { not: 'MANUAL' } },
          select: { billingInterval: true },
        },
      },
    }),
    prisma.subscription.count({ where: { status: 'ACTIVE' } }),
  ]);
  return {
    mrrCents: plans
      .flatMap((p) =>
        p.subscriptions.map((s) =>
          s.billingInterval === 'YEAR' ? Math.round(p.yearlyPriceCents / 12) : p.monthlyPriceCents
        )
      )
      .reduce((sum, cents) => sum + cents, 0),
    activeSubscriptions,
  };
}

/** `?page=` and `?limit=` of a list, with the `meta` that tells the page how much there is. */
export function paging(query: AuthenticatedRequest['query'], defaultLimit: number, maxLimit = 200) {
  const whole = (raw: unknown, fallback: number) => Math.floor(Number(raw)) || fallback;
  const page = Math.min(1_000_000, Math.max(1, whole(query.page, 1)));
  const limit = Math.min(maxLimit, Math.max(1, whole(query.limit, defaultLimit)));
  return {
    args: { skip: (page - 1) * limit, take: limit },
    meta: (total: number) => ({ page, limit, total, totalPages: Math.ceil(total / limit) }),
  };
}
