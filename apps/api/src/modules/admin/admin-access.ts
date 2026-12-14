import { hasAdminPermission, type AdminPermission } from '@neqtra/types';
import type { AuthenticatedRequest } from '../../middleware/auth.js';

export const adminCan = (req: AuthenticatedRequest, p: AdminPermission): boolean =>
  hasAdminPermission(req.auth!.isPlatformAdmin, req.auth!.adminPermissions, p);

/** Prisma `omit` for Subscription: billing-provider identifiers are billing data, never fetched without admin:billing:read. */
export const subscriptionBillingOmit = (req: AuthenticatedRequest) => {
  const hide = !adminCan(req, 'admin:billing:read');
  return { provider: hide, externalSubId: hide, externalCustomerId: hide };
};
