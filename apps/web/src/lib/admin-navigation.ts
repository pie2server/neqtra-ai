import {
  Activity,
  Bot,
  Boxes,
  Building2,
  Cpu,
  CreditCard,
  Flag,
  GitBranch,
  Globe,
  History,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  Lock,
  Palette,
  Phone,
  Plug,
  Receipt,
  Repeat,
  Rocket,
  ScrollText,
  Settings,
  Sliders,
  Users,
  KeyRound,
} from 'lucide-react';

import type { AdminPermission } from '@neqtra/types';

export type AdminOperatingMode = 'platform' | 'studio' | 'tenant';

export interface AdminModeMeta {
  id: AdminOperatingMode;
  label: string;
  shortLabel: string;
  description: string;
  defaultPath: string;
}

export const ADMIN_MODES: AdminModeMeta[] = [
  {
    id: 'platform',
    label: 'Platform Control',
    shortLabel: 'Platform',
    description: 'Manage global infrastructure, organizations, billing, AI routing, operations, and governance',
    defaultPath: '/admin/overview',
  },
  {
    id: 'studio',
    label: 'Experience Studio',
    shortLabel: 'Studio',
    description: 'Configure website pages, customer dashboard layout, brand tokens, templates, and releases',
    defaultPath: '/admin/studio/website',
  },
  {
    id: 'tenant',
    label: 'Tenant Control',
    shortLabel: 'Tenants',
    description: 'Operate individual customer organizations, memberships, entitlements, integrations, and branded experience',
    defaultPath: '/admin/tenant',
  },
];

export interface AdminNavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  mode: AdminOperatingMode;
  keywords?: string;
  end?: boolean;
}

export interface AdminNavGroup {
  heading: string;
  items: AdminNavItem[];
}

export const PLATFORM_NAV_GROUPS: AdminNavGroup[] = [
  {
    heading: 'Command',
    items: [
      { to: '/admin/overview', label: 'Executive Overview', icon: LayoutDashboard, mode: 'platform', keywords: 'kpis mrr revenue command' },
      { to: '/admin/system-health', label: 'Infrastructure & Health', icon: Activity, mode: 'platform', keywords: 'postgres redis bullmq latency' },
    ],
  },
  {
    heading: 'Tenants & Access',
    items: [
      { to: '/admin/organizations', label: 'Organizations', icon: Building2, mode: 'platform', keywords: 'tenants customers accounts' },
      { to: '/admin/users', label: 'Users & Access Control', icon: Users, mode: 'platform', keywords: 'rbac roles members security' },
      { to: '/admin/workspaces', label: 'Workspaces', icon: Layers, mode: 'platform', keywords: 'timezones isolation' },
    ],
  },
  {
    heading: 'Plans, Billing & AI',
    items: [
      { to: '/admin/plans', label: 'Plans & Entitlements', icon: CreditCard, mode: 'platform', keywords: 'tiers pricing quotas' },
      { to: '/admin/subscriptions', label: 'Subscriptions', icon: Repeat, mode: 'platform', keywords: 'mrr trials status' },
      { to: '/admin/billing', label: 'Billing & Ledger', icon: Receipt, mode: 'platform', keywords: 'invoices payments refunds' },
      { to: '/admin/ai', label: 'AI Providers & Models', icon: Bot, mode: 'platform', keywords: 'openai gemini anthropic omniroute' },
      { to: '/admin/ai-usage', label: 'AI Usage & Credits', icon: Cpu, mode: 'platform', keywords: 'tokens ledger budget' },
    ],
  },
  {
    heading: 'Operations',
    items: [
      { to: '/admin/agents', label: 'Agent Management', icon: Bot, mode: 'platform', keywords: 'autonomous outbound inbox agents' },
      { to: '/admin/workflows', label: 'Workflow Management', icon: GitBranch, mode: 'platform', keywords: 'queues bullmq automation' },
      { to: '/admin/integrations', label: 'Integrations', icon: Plug, mode: 'platform', keywords: 'oauth smtp crm calendar' },
      { to: '/admin/phone', label: 'Inbound Calls', icon: Phone, mode: 'platform', keywords: 'phone ai receptionist inbound calls numbers caller id approve stop dialer' },
      { to: '/admin/inbox-monitor', label: 'Inbox Delivery', icon: Inbox, mode: 'platform', keywords: 'email delivery health' },
    ],
  },
  {
    heading: 'Security & Governance',
    items: [
      { to: '/admin/support', label: 'Support Operations', icon: LifeBuoy, mode: 'platform', keywords: 'tickets impersonation' },
      { to: '/admin/security', label: 'Security Center', icon: Lock, mode: 'platform', keywords: 'alerts sessions impersonation' },
      { to: '/admin/audit-logs', label: 'Audit Logs', icon: ScrollText, mode: 'platform', keywords: 'trail compliance events' },
      { to: '/admin/feature-flags', label: 'Feature Rollouts', icon: Flag, mode: 'platform', keywords: 'flags rollout percentage plans' },
      { to: '/admin/services', label: 'Service Keys', icon: KeyRound, mode: 'platform', keywords: 'email resend stripe razorpay google microsoft slack api secrets' },
      { to: '/admin/settings', label: 'Platform Settings', icon: Settings, mode: 'platform', keywords: 'global config' },
    ],
  },
];

export const STUDIO_NAV_GROUPS: AdminNavGroup[] = [
  {
    heading: 'Digital Surfaces',
    items: [
      { to: '/admin/studio/website', label: 'Website Studio', icon: Globe, mode: 'studio', keywords: 'homepage seo header footer sections' },
      { to: '/admin/studio/app', label: 'App Experience Studio', icon: LayoutTemplate, mode: 'studio', keywords: 'dashboard sidebar widgets announcements' },
      { to: '/admin/studio/brand', label: 'Brand & Media Tokens', icon: Palette, mode: 'studio', keywords: 'colors typography logo contrast' },
    ],
  },
  {
    heading: 'Architecture & Releases',
    items: [
      { to: '/admin/studio/components', label: 'Component Registry', icon: Boxes, mode: 'studio', keywords: 'blocks schemas templates' },
      { to: '/admin/studio/releases', label: 'Releases & Rollback', icon: Rocket, mode: 'studio', keywords: 'versions publish diff history' },
    ],
  },
];

export function buildTenantNavGroups(orgId: string | null): AdminNavGroup[] {
  const base = orgId ? `/admin/tenant/${orgId}` : '/admin/tenant';
  return [
    {
      heading: 'Tenant Directory',
      items: [
        { to: '/admin/tenant', label: 'All Organizations', icon: Building2, mode: 'tenant', end: true, keywords: 'switch tenant directory' },
      ],
    },
    {
      heading: 'Selected Environment',
      items: [
        { to: orgId ? `${base}/overview` : '/admin/tenant', label: 'Tenant Overview', icon: LayoutDashboard, mode: 'tenant', keywords: 'profile status plan' },
        { to: orgId ? `${base}/users` : '/admin/tenant', label: 'Users & Memberships', icon: Users, mode: 'tenant', keywords: 'members roles invitations owner' },
        { to: orgId ? `${base}/experience` : '/admin/tenant', label: 'Tenant Experience', icon: Palette, mode: 'tenant', keywords: 'branding layout widgets announcements' },
        { to: orgId ? `${base}/product` : '/admin/tenant', label: 'Product & Quotas', icon: Sliders, mode: 'tenant', keywords: 'entitlements modules limits credits' },
        { to: orgId ? `${base}/integrations` : '/admin/tenant', label: 'Tenant Integrations', icon: Plug, mode: 'tenant', keywords: 'connections sync failures' },
        { to: orgId ? `${base}/operations` : '/admin/tenant', label: 'Tenant Operations', icon: History, mode: 'tenant', keywords: 'activity tickets history releases' },
      ],
    },
  ];
}

// Same permission each page's primary API enforces server-side; hiding is convenience only.
const NAV_PERMISSIONS: Record<string, AdminPermission> = {
  '/admin/overview': 'admin:overview:read',
  '/admin/system-health': 'admin:overview:read',
  '/admin/organizations': 'admin:orgs:read',
  '/admin/users': 'admin:users:read',
  '/admin/workspaces': 'admin:workspaces:read',
  '/admin/plans': 'admin:billing:read',
  '/admin/subscriptions': 'admin:billing:read',
  '/admin/billing': 'admin:billing:read',
  '/admin/ai': 'admin:ai:read',
  '/admin/ai-usage': 'admin:ai:read',
  '/admin/agents': 'admin:operations:read',
  '/admin/workflows': 'admin:operations:read',
  '/admin/phone': 'admin:orgs:read',
  '/admin/inbox-monitor': 'admin:operations:read',
  '/admin/integrations': 'admin:integrations:read',
  '/admin/support': 'admin:support:read',
  '/admin/security': 'admin:security:read',
  '/admin/audit-logs': 'admin:security:read',
  '/admin/feature-flags': 'admin:settings:manage',
  '/admin/services': 'admin:*',
  '/admin/settings': 'admin:settings:manage',
};

export function requiredPermissionForNav(to: string): AdminPermission | null {
  if (to.startsWith('/admin/studio')) return 'admin:studio:read';
  if (to.startsWith('/admin/tenant')) return 'admin:orgs:read';
  return NAV_PERMISSIONS[to] ?? null;
}

export function filterNavGroupsByPermission(
  groups: AdminNavGroup[],
  can: (p: AdminPermission) => boolean
): AdminNavGroup[] {
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        const p = requiredPermissionForNav(i.to);
        return !p || can(p);
      }),
    }))
    .filter((g) => g.items.length > 0);
}

/** Modes with at least one permitted page; a mode whose default page is denied opens its first permitted page. */
export function visibleAdminModes(
  can: (p: AdminPermission) => boolean,
  activeOrgId: string | null
): AdminModeMeta[] {
  const groupsFor: Record<AdminOperatingMode, AdminNavGroup[]> = {
    platform: PLATFORM_NAV_GROUPS,
    studio: STUDIO_NAV_GROUPS,
    tenant: buildTenantNavGroups(activeOrgId),
  };
  return ADMIN_MODES.flatMap((m) => {
    const first = filterNavGroupsByPermission(groupsFor[m.id], can)[0]?.items[0];
    if (!first) return [];
    const p = requiredPermissionForNav(m.defaultPath);
    return [!p || can(p) ? m : { ...m, defaultPath: first.to }];
  });
}

export function resolveAdminModeFromPath(pathname: string): AdminOperatingMode {
  if (pathname.startsWith('/admin/studio')) return 'studio';
  if (pathname.startsWith('/admin/tenant/')) return 'tenant';
  if (pathname === '/admin/tenant') return 'tenant';
  return 'platform';
}

export function getAllSearchableNavItems(activeOrgId: string | null): AdminNavItem[] {
  return [
    ...PLATFORM_NAV_GROUPS.flatMap((g) => g.items),
    ...STUDIO_NAV_GROUPS.flatMap((g) => g.items),
    ...buildTenantNavGroups(activeOrgId).flatMap((g) => g.items),
  ];
}

export function resolveAdminContextMeta(
  pathname: string,
  activeOrgId: string | null,
  activeOrgName: string | null
): { mode: AdminOperatingMode; pageLabel: string; documentTitle: string } {
  const mode = resolveAdminModeFromPath(pathname);
  const modeLabel = ADMIN_MODES.find((m) => m.id === mode)?.label ?? 'Control Center';
  if (pathname === '/admin' || pathname === '/admin/overview') {
    return {
      mode,
      pageLabel: 'Executive Overview',
      documentTitle: `Executive Overview · ${modeLabel} — Neqtra Admin`,
    };
  }
  if (pathname.startsWith('/admin/tenants')) {
    return {
      mode,
      pageLabel: 'Organizations',
      documentTitle: `Organizations · ${modeLabel} — Neqtra Admin`,
    };
  }
  const items = [
    ...PLATFORM_NAV_GROUPS.flatMap((g) => g.items),
    ...STUDIO_NAV_GROUPS.flatMap((g) => g.items),
    ...buildTenantNavGroups(activeOrgId).flatMap((g) => g.items),
  ];
  const exact = items.find((i) => i.to === pathname);
  const prefix =
    exact ??
    [...items]
      .sort((a, b) => b.to.length - a.to.length)
      .find((i) => i.to !== '/admin/tenant' && pathname.startsWith(i.to));
  const label = prefix?.label ?? (mode === 'tenant' ? 'Tenant Workspace' : 'Control Center');
  const scopePrefix = mode === 'tenant' && activeOrgName ? `${activeOrgName} · ` : '';
  return {
    mode,
    pageLabel: label,
    documentTitle: `${scopePrefix}${label} · ${modeLabel} — Neqtra Admin`,
  };
}
