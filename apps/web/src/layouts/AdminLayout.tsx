import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Globe,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  Palette,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { useLogout } from '../hooks/useSession';
import { useAdminContextStore } from '../store/adminContext';
import {
  ADMIN_MODES,
  type AdminOperatingMode,
  buildTenantNavGroups,
  filterNavGroupsByPermission,
  visibleAdminModes,
  getAllSearchableNavItems,
  requiredPermissionForNav,
  PLATFORM_NAV_GROUPS,
  resolveAdminContextMeta,
  STUDIO_NAV_GROUPS,
} from '../lib/admin-navigation';
import { Badge } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { AdminBreadcrumbs } from '../components/admin/AdminPrimitives';
import { TwoFactorCard } from '../components/settings/SecurityCards';
import { ImpersonationBanner } from '../components/admin/ImpersonationBanner';
import { cn } from '../lib/cn';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';
import { type CorbelPalette } from '../components/charts/CorbelCharts';
import { GlobalThemeControl } from '../components/ui/GlobalThemeControl';
import {
  CORBEL_SHELL_THEMES,
  readStoredCorbelPalette,
} from '../styles/corbel-shell-theme';

interface OrgQuickOption {
  id: string;
  name: string;
  slug: string;
  status: string;
}

const MODE_ICONS: Record<AdminOperatingMode, typeof Shield> = {
  platform: Layers,
  studio: Palette,
  tenant: Building2,
};

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgId: routeOrgId } = useParams<{ orgId?: string }>();
  const { user } = useAuthStore();
  const logout = useLogout();
  const {
    selectedTenantOrgId,
    selectedTenantOrgName,
    setSelectedTenantOrg,
  } = useAdminContextStore();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [palette, setPalette] = useState<CorbelPalette>(readStoredCorbelPalette);
  const [sidebarTip, setSidebarTip] = useState<{ label: string; top: number; left: number } | null>(
    null
  );

  useEffect(() => {
    const syncPalette = (ev?: Event) => {
      const custom = ev as CustomEvent<string> | undefined;
      if (custom?.detail && custom.detail in CORBEL_SHELL_THEMES) {
        setPalette(custom.detail as CorbelPalette);
      } else {
        setPalette(readStoredCorbelPalette());
      }
    };
    window.addEventListener('neqtra-palette-change', syncPalette);
    window.addEventListener('storage', syncPalette);
    return () => {
      window.removeEventListener('neqtra-palette-change', syncPalette);
      window.removeEventListener('storage', syncPalette);
    };
  }, []);

  useEffect(() => {
    if (!collapsed) setSidebarTip(null);
  }, [collapsed]);

  const showSidebarTip = (target: EventTarget | null) => {
    if (!collapsed || !(target instanceof HTMLElement)) {
      setSidebarTip(null);
      return;
    }
    const item = target.closest<HTMLElement>(
      'a[data-tip], button[data-tip], a[title], button[title], a[aria-label], button[aria-label]'
    );
    if (!item) {
      setSidebarTip(null);
      return;
    }
    const label =
      item.getAttribute('data-tip') || item.getAttribute('title') || item.getAttribute('aria-label');
    if (!label) {
      setSidebarTip(null);
      return;
    }
    if (item.hasAttribute('title')) {
      item.setAttribute('data-tip', label);
      item.removeAttribute('title');
    }
    const rect = item.getBoundingClientRect();
    setSidebarTip({ label, top: rect.top + rect.height / 2, left: rect.right + 12 });
  };

  const hideSidebarTip = () => setSidebarTip(null);

  const sb = CORBEL_SHELL_THEMES[palette];

  const activeOrgId = routeOrgId ?? selectedTenantOrgId;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const healthQuery = useQuery({
    queryKey: ['admin-health'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        redis?: { connected: boolean; latencyMs?: number };
        process: { uptimeSec: number; rssMb: number; heapUsedMb: number; nodeVersion: string };
      }>('/admin/system-health'),
    refetchInterval: 30_000,
  });

  const orgOptionsQuery = useQuery({
    queryKey: ['admin-org-switcher-options'],
    queryFn: () => api.get<OrgQuickOption[]>('/admin/organizations?limit=50'),
    staleTime: 60_000,
  });

  const resolvedOrgName = useMemo(() => {
    if (!activeOrgId) return null;
    const found = orgOptionsQuery.data?.find((o) => o.id === activeOrgId);
    return found?.name ?? (selectedTenantOrgId === activeOrgId ? selectedTenantOrgName : null);
  }, [activeOrgId, orgOptionsQuery.data, selectedTenantOrgId, selectedTenantOrgName]);

  const contextMeta = useMemo(
    () => resolveAdminContextMeta(location.pathname, activeOrgId, resolvedOrgName),
    [location.pathname, activeOrgId, resolvedOrgName]
  );

  useEffect(() => {
    document.title = contextMeta.documentTitle;
  }, [contextMeta.documentTitle]);

  const canAdmin = useMemo(
    () => (p: AdminPermission) =>
      hasAdminPermission(Boolean(user?.isPlatformAdmin), user?.adminPermissions, p),
    [user?.isPlatformAdmin, user?.adminPermissions]
  );

  const activeSidebarGroups = useMemo(() => {
    const groups =
      contextMeta.mode === 'studio'
        ? STUDIO_NAV_GROUPS
        : contextMeta.mode === 'tenant'
          ? buildTenantNavGroups(activeOrgId)
          : PLATFORM_NAV_GROUPS;
    return filterNavGroupsByPermission(groups, canAdmin);
  }, [contextMeta.mode, activeOrgId, canAdmin]);

  const searchableItems = useMemo(
    () =>
      getAllSearchableNavItems(activeOrgId).filter((i) => {
        const p = requiredPermissionForNav(i.to);
        return !p || canAdmin(p);
      }),
    [activeOrgId, canAdmin]
  );

  const modes = useMemo(() => visibleAdminModes(canAdmin, activeOrgId), [canAdmin, activeOrgId]);

  const filteredNav = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return searchableItems;
    return searchableItems.filter(
      (n) =>
        n.label.toLowerCase().includes(q) ||
        n.to.toLowerCase().includes(q) ||
        (n.keywords && n.keywords.includes(q))
    );
  }, [cmdQuery, searchableItems]);

  const handleModeSwitch = (mode: AdminOperatingMode) => {
    if (mode === 'tenant' && activeOrgId) {
      navigate(`/admin/tenant/${activeOrgId}/overview`);
      setMobileOpen(false);
      return;
    }
    const target = modes.find((m) => m.id === mode);
    if (target) {
      navigate(target.defaultPath);
      setMobileOpen(false);
    }
  };

  const handleOrgSelectChange = (nextOrgId: string) => {
    if (!nextOrgId) {
      setSelectedTenantOrg(null);
      navigate('/admin/tenant');
      return;
    }
    const found = orgOptionsQuery.data?.find((o) => o.id === nextOrgId);
    if (found) {
      setSelectedTenantOrg({ id: found.id, name: found.name });
    }
    const sectionMatch = location.pathname.match(/^\/admin\/tenant\/[^/]+\/([^/]+)/);
    const section = sectionMatch?.[1] ?? 'overview';
    navigate(`/admin/tenant/${nextOrgId}/${section}`);
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'group relative flex items-center gap-2.5 text-[12.5px] leading-tight transition-all duration-150 rounded-full',
      isActive
        ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold shadow-[0_8px_18px_-10px_rgba(20,32,42,0.55)]'
        : 'text-[var(--sb-text)] font-medium hover:bg-[var(--sb-hover-bg)]',
      collapsed ? 'justify-center h-10 w-10 mx-auto px-0' : 'px-3 py-2'
    );

  // Prefer the permission-adjusted mode so its links (breadcrumb root) open a page this admin can use.
  const activeModeMeta =
    modes.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES[0];

  const userInitials = (user?.fullName || user?.email || 'PA')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sidebarStyle = {
    background: sb.bg,
    '--sb-active-bg': sb.activeBg,
    '--sb-active-text': sb.activeText,
    '--sb-active-icon': sb.activeIcon,
    '--sb-hover-bg': sb.hoverBg,
    '--sb-accent-soft': sb.accentSoft,
    '--sb-accent-text': sb.accentText,
    '--sb-text': sb.text,
    '--sb-muted': sb.muted,
    '--sb-divider': sb.divider,
    '--admin-banner-bg': sb.bannerBg,
  } as React.CSSProperties;

  const renderSidebar = (isMobile = false) => (
    <div className="flex flex-col h-full backdrop-blur-md relative" style={sidebarStyle}>
      {/* Brand Lockup */}
      <div
        style={{ borderBottomColor: sb.divider }}
        className={cn(
          'relative h-14 border-b flex items-center shrink-0',
          collapsed && !isMobile ? 'justify-center px-2' : 'justify-between px-3.5 gap-2'
        )}
      >
        <Link
          to={modes[0]?.defaultPath ?? '/admin/overview'}
          aria-label="Neqtra Control"
          className={cn(
            'flex items-center gap-2.5 min-w-0 rounded-lg',
            collapsed && !isMobile && 'justify-center h-9 w-9'
          )}
        >
          <img
            src="/icons/icon-green-192.png"
            alt="Neqtra AI"
            style={{ filter: sb.logoFilter }}
            className="h-8 w-8 rounded-lg object-contain shrink-0 transition-[filter] duration-300"
          />
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p
                style={{ color: sb.text }}
                className="font-display font-bold text-[14px] tracking-tight truncate leading-tight"
              >
                Neqtra <span style={{ color: sb.accentText }}>Control</span>
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <p
                  style={{ color: sb.muted }}
                  className="text-[10px] uppercase tracking-wider font-semibold truncate"
                >
                  {activeModeMeta.shortLabel} Console
                </p>
              </div>
            </div>
          )}
        </Link>
        {!isMobile && (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={
              collapsed
                ? 'hidden lg:flex absolute -right-3 top-1/2 -translate-y-1/2 z-50 h-6 w-6 items-center justify-center rounded-full bg-white border border-[var(--sb-divider)] shadow-[0_6px_14px_-6px_rgba(20,32,42,0.35)] text-[var(--sb-text)] hover:bg-[var(--sb-active-bg)] hover:text-[var(--sb-active-text)] hover:border-transparent cursor-pointer transition-all'
                : 'hidden lg:flex h-7 w-7 items-center justify-center rounded-full text-[var(--sb-muted)] hover:bg-[var(--sb-hover-bg)] hover:text-[var(--sb-text)] transition-colors cursor-pointer'
            }
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Mobile Operating Mode Switcher */}
      {isMobile && (
        <div
          style={{ borderBottomColor: sb.divider }}
          className="px-3 pt-3 pb-2.5 border-b space-y-1.5"
        >
          <p
            style={{ color: sb.muted }}
            className="px-1 text-[10px] font-semibold uppercase tracking-wider"
          >
            Operating Mode
          </p>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleModeSwitch(m.id)}
                style={
                  contextMeta.mode === m.id
                    ? { backgroundColor: sb.activeBg, color: sb.activeText }
                    : { color: sb.muted, borderColor: sb.border }
                }
                className={cn(
                  'px-2 py-1.5 rounded-full text-[11px] font-semibold transition-all text-center',
                  contextMeta.mode === m.id ? 'shadow-sm' : 'bg-white/60 border hover:bg-white'
                )}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Navigation Groups */}
      <nav className="flex-1 px-2.5 py-3.5 space-y-4 overflow-y-auto admin-sidebar-scroll">
        {activeSidebarGroups.map((group) => (
          <div key={group.heading} className="space-y-1">
            {(!collapsed || isMobile) && (
              <p
                style={{ color: sb.muted }}
                className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] opacity-75"
              >
                {group.heading}
              </p>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isPlaceholderTenantLink =
                contextMeta.mode === 'tenant' && !activeOrgId && !item.end && item.to === '/admin/tenant';
              if (isPlaceholderTenantLink) {
                return (
                  <div
                    key={`${item.to}-${item.label}`}
                    title="Select an organization first"
                    className={cn(
                      'flex items-center gap-2.5 rounded-full text-[12.5px] leading-tight opacity-45 cursor-not-allowed select-none',
                      collapsed && !isMobile ? 'justify-center h-10 w-10 mx-auto px-0' : 'px-3 py-2'
                    )}
                    style={{ color: sb.muted }}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                  </div>
                );
              }
              return (
                <NavLink
                  key={`${item.to}-${item.label}`}
                  to={item.to}
                  end={item.end}
                  title={collapsed && !isMobile ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={navClass}
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className="h-4 w-4 shrink-0 transition-colors"
                        style={{ color: isActive ? sb.activeIcon : sb.muted }}
                      />
                      {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Super Admin Identity & Sign Out Footer */}
      <div style={{ borderTopColor: sb.divider }} className="border-t p-2.5 shrink-0">
        {collapsed && !isMobile ? (
          <div className="flex flex-col items-center gap-2">
            <div
              style={{ backgroundColor: sb.activeBg, color: sb.activeText }}
              title={user?.fullName || 'Platform Admin'}
              className="h-9 w-9 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0"
            >
              {userInitials}
            </div>
            <Link
              to="/admin/account"
              title="Your sign-in: password, two-step sign-in, devices"
              aria-label="Your sign-in"
              className="p-1.5 rounded-full text-[var(--sb-muted)] hover:bg-black/[0.06] transition-colors shrink-0"
            >
              <KeyRound className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              aria-label="Sign out"
              className="h-9 w-9 rounded-full flex items-center justify-center text-[var(--sb-muted)] hover:bg-[#FEE2E2]/85 hover:text-[#B91C1C] transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div
            style={{ borderColor: sb.border }}
            className="flex items-center justify-between gap-2.5 rounded-2xl bg-white/75 border p-2"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                style={{ backgroundColor: sb.activeBg, color: sb.activeText }}
                className="h-8 w-8 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0"
              >
                {userInitials}
              </div>
              <div className="min-w-0">
                <p style={{ color: sb.text }} className="text-xs font-semibold truncate">
                  {user?.fullName || 'Platform Admin'}
                </p>
                <p style={{ color: sb.muted }} className="text-[10.5px] truncate">
                  {user?.email}
                </p>
              </div>
            </div>
            <Link
              to="/admin/account"
              title="Your sign-in: password, two-step sign-in, devices"
              aria-label="Your sign-in"
              className="p-1.5 rounded-full text-[var(--sb-muted)] hover:bg-black/[0.06] transition-colors shrink-0"
            >
              <KeyRound className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-full text-[var(--sb-muted)] hover:bg-[#FEE2E2]/85 hover:text-[#B91C1C] transition-colors shrink-0"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-palette={palette}
      style={{ '--admin-banner-bg': sb.bannerBg } as React.CSSProperties}
      className="min-h-screen flex admin-shell cb-scope cb-mesh-backdrop"
    >
      <aside
        onMouseOver={(e) => showSidebarTip(e.target)}
        onMouseLeave={hideSidebarTip}
        onFocus={(e) => showSidebarTip(e.target)}
        onBlur={hideSidebarTip}
        onClick={hideSidebarTip}
        style={{ borderRightColor: sb.border }}
        className={cn(
          'hidden lg:flex flex-col sticky top-0 h-screen border-r shrink-0 transition-all duration-200 z-40 shadow-[8px_0_32px_-24px_rgba(20,32,42,0.22)]',
          collapsed ? 'w-[68px]' : 'w-[252px]'
        )}
      >
        {renderSidebar(false)}
      </aside>

      {collapsed &&
        sidebarTip &&
        createPortal(
          <div
            role="tooltip"
            style={{
              top: sidebarTip.top,
              left: sidebarTip.left,
              backgroundColor: sb.tooltipBg,
            }}
            className="fixed -translate-y-1/2 z-[90] pointer-events-none px-3 py-1.5 rounded-xl text-white text-xs font-semibold whitespace-nowrap shadow-[0_14px_32px_-12px_rgba(16,24,40,0.45)] flex items-center gap-2 animate-fade-in"
          >
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ backgroundColor: sb.tooltipDot }}
              aria-hidden="true"
            />
            {sidebarTip.label}
            <span
              aria-hidden="true"
              style={{ backgroundColor: sb.tooltipBg }}
              className="absolute -left-1 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rotate-45 rounded-[2px]"
            />
          </div>,
          document.body
        )}

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[268px] h-full border-r border-black/10 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              style={{ color: sb.muted }}
              className="absolute top-3.5 right-3 z-10 p-1.5 rounded-full hover:bg-black/5"
              aria-label="Close admin menu"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </div>
          <div className="flex-1 bg-slate-950/35 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-clip">
        <ImpersonationBanner />

        <header
          style={{ background: sb.bg, borderBottomColor: sb.border }}
          className="backdrop-blur-md border-b sticky top-0 z-30"
        >
          {/* Primary Utility Header */}
          <div
            className={cn(
              'h-14 flex items-center justify-between gap-3 transition-all duration-200',
              collapsed ? 'px-4 lg:pl-7 lg:pr-7' : 'px-4 lg:px-7'
            )}
          >
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                style={{ borderColor: sb.border, color: sb.text }}
                className="lg:hidden p-2 rounded-full bg-white/80 hover:bg-white border"
                aria-label="Open admin menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span style={{ color: sb.text }} className="sm:hidden text-sm font-display font-bold truncate">
                {contextMeta.pageLabel}
              </span>
              <div className="hidden sm:block min-w-0">
                <AdminBreadcrumbs
                  items={[
                    { label: activeModeMeta.label, to: activeModeMeta.defaultPath },
                    ...(contextMeta.mode === 'tenant' && resolvedOrgName && activeOrgId
                      ? [{ label: resolvedOrgName, to: `/admin/tenant/${activeOrgId}/overview` }]
                      : []),
                    { label: contextMeta.pageLabel },
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <GlobalThemeControl />

              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                style={{ borderColor: sb.border, color: sb.muted }}
                className="hidden sm:inline-flex items-center gap-2 h-8 px-3.5 rounded-full border bg-white/75 hover:bg-white text-xs shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)] transition-colors"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Quick jump...</span>
                <kbd
                  style={{ borderColor: sb.divider, color: sb.muted }}
                  className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-white border rounded-md"
                >
                  ⌘K
                </kbd>
              </button>

              {healthQuery.data ? (
                <Link
                  to="/admin/system-health"
                  title="Inspect system health"
                  className={cn(
                    'inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full border text-[11px] font-semibold transition-colors shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)]',
                    healthQuery.data.redis?.connected === false
                      ? 'border-amber-200/90 bg-amber-50/90 text-amber-800 hover:bg-amber-50'
                      : 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-50'
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      healthQuery.data.redis?.connected === false
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                    )}
                  />
                  <span className="hidden sm:inline tabular-nums">
                    DB {healthQuery.data.database.latencyMs}ms ·{' '}
                  </span>
                  <span>{healthQuery.data.redis?.connected ? 'Systems Live' : 'Redis Offline'}</span>
                </Link>
              ) : (
                <Badge variant="neutral">Telemetry...</Badge>
              )}
            </div>
          </div>

          {/* Operating-Mode & Scope Context Strip */}
          <div
            style={{ borderTopColor: sb.divider }}
            className={cn(
              'py-2 border-t flex flex-wrap items-center justify-between gap-2.5',
              collapsed ? 'px-4 lg:pl-7 lg:pr-7' : 'px-4 lg:px-7'
            )}
          >
            <div
              role="tablist"
              aria-label="Control Center Operating Mode"
              style={{ backgroundColor: 'rgba(20,32,42,0.06)' }}
              className="grid w-full sm:w-auto sm:inline-flex items-center p-1 rounded-full max-w-full gap-0.5"
            >
              {modes.map((m) => {
                const Icon = MODE_ICONS[m.id];
                const active = contextMeta.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleModeSwitch(m.id)}
                    style={
                      active
                        ? { backgroundColor: sb.activeBg, color: sb.activeText }
                        : { color: sb.muted }
                    }
                    className={cn(
                      'inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 sm:py-1 rounded-full text-[11.5px] whitespace-nowrap transition-all',
                      active ? 'font-semibold shadow-sm' : 'font-medium hover:bg-white/65'
                    )}
                  >
                    <Icon
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: active ? sb.activeIcon : sb.muted }}
                    />
                    <span className="sm:hidden">{m.shortLabel}</span>
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              {contextMeta.mode === 'tenant' ? (
                <div className="inline-flex items-center gap-2 max-w-full">
                  <span
                    style={{ color: sb.muted }}
                    className="text-[11px] font-semibold uppercase tracking-wider hidden md:inline"
                  >
                    Tenant Scope
                  </span>
                  <select
                    aria-label="Active Tenant Organization"
                    value={activeOrgId ?? ''}
                    onChange={(e) => handleOrgSelectChange(e.target.value)}
                    style={{ borderColor: sb.border, color: sb.text }}
                    className="h-8 max-w-[240px] px-3 rounded-full border bg-white/85 text-xs font-medium shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)]"
                  >
                    <option value="">All Organizations Directory</option>
                    {(orgOptionsQuery.data ?? []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.status})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div
                  style={{ backgroundColor: sb.accentSoft, color: sb.accentText }}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>
                    {contextMeta.mode === 'studio'
                      ? 'Experience Governance Scope'
                      : 'Global Platform Scope'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 lg:p-7 max-w-[1460px] w-full mx-auto min-w-0">
          {user?.adminTwoFactorRequired && !user.twoFactorEnabled ? (
            <TwoFactorCard why="Admins need two-step sign-in. Turn it on to continue." />
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <Modal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        title="Command Palette — Neqtra Control"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              type="text"
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
              placeholder="Jump to Platform, Experience Studio, or Tenant Control..."
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-100">
            {filteredNav.map((item) => {
              const Icon = item.icon;
              const modeShort = ADMIN_MODES.find((m) => m.id === item.mode)?.shortLabel ?? item.mode;
              return (
                <button
                  key={`${item.mode}-${item.to}-${item.label}`}
                  type="button"
                  onClick={() => {
                    navigate(item.to);
                    setCmdOpen(false);
                    setCmdQuery('');
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs text-slate-900 hover:bg-emerald-50/60 transition-colors"
                >
                  <span className="flex items-center gap-2.5 font-medium min-w-0">
                    <span className="h-7 w-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate">{item.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold uppercase">
                      {modeShort}
                    </span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 truncate max-w-[160px]">
                    {item.to}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
