import { describe, expect, it } from 'vitest';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';
import {
  buildTenantNavGroups,
  filterNavGroupsByPermission,
  PLATFORM_NAV_GROUPS,
  requiredPermissionForNav,
  STUDIO_NAV_GROUPS,
  visibleAdminModes,
} from './lib/admin-navigation';

const canFor = (perms: string[]) => (p: AdminPermission) => hasAdminPermission(true, perms, p);
const links = (groups: ReturnType<typeof filterNavGroupsByPermission>) => groups.flatMap((g) => g.items.map((i) => i.to));

describe('L5: admin navigation follows admin permissions', () => {
  it('every platform page maps to the permission its API enforces', () => {
    for (const item of PLATFORM_NAV_GROUPS.flatMap((g) => g.items)) {
      expect(requiredPermissionForNav(item.to), item.to).not.toBeNull();
    }
    expect(requiredPermissionForNav('/admin/studio/brand')).toBe('admin:studio:read');
    expect(requiredPermissionForNav('/admin/tenant/abc/users')).toBe('admin:orgs:read');
  });

  it('a view-only organization admin sees only organization pages', () => {
    const visible = links(filterNavGroupsByPermission(PLATFORM_NAV_GROUPS, canFor(['admin:orgs:read'])));
    expect(visible).toEqual(['/admin/organizations', '/admin/phone']);
    expect(filterNavGroupsByPermission(STUDIO_NAV_GROUPS, canFor(['admin:orgs:read']))).toEqual([]);
    expect(links(filterNavGroupsByPermission(buildTenantNavGroups('org-1'), canFor(['admin:orgs:read'])))).toContain(
      '/admin/tenant/org-1/overview'
    );
  });

  it('a full admin sees everything and empty groups are dropped for others', () => {
    const all = PLATFORM_NAV_GROUPS.flatMap((g) => g.items).length;
    expect(links(filterNavGroupsByPermission(PLATFORM_NAV_GROUPS, canFor(['*'])))).toHaveLength(all);
    const billingOnly = filterNavGroupsByPermission(PLATFORM_NAV_GROUPS, canFor(['admin:billing:read']));
    expect(billingOnly.map((g) => g.heading)).toEqual(['Plans, Billing & AI']);
    expect(links(billingOnly)).toEqual(['/admin/plans', '/admin/subscriptions', '/admin/billing']);
  });
});

describe('G9.1: mode switcher shows only modes the admin can use', () => {
  const modes = (perms: string[], org: string | null = null) =>
    visibleAdminModes(canFor(perms), org).map((m) => [m.id, m.defaultPath]);

  it('a full admin sees all three modes at their default pages', () => {
    expect(modes(['*'])).toEqual([
      ['platform', '/admin/overview'],
      ['studio', '/admin/studio/website'],
      ['tenant', '/admin/tenant'],
    ]);
  });

  it('orgs:read alone hides Studio, and Platform opens Organizations instead of the denied Overview', () => {
    expect(modes(['admin:orgs:read'])).toEqual([
      ['platform', '/admin/organizations'],
      ['tenant', '/admin/tenant'],
    ]);
  });

  it('studio:read alone shows only Studio; an admin with no permissions sees no modes', () => {
    expect(modes(['admin:studio:read'])).toEqual([['studio', '/admin/studio/website']]);
    expect(modes([])).toEqual([]);
  });
});
