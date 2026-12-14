import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeftRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Globe,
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
import { ImpersonationBanner } from '../components/admin/ImpersonationBanner';
import { cn } from '../lib/cn';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';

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
  const { user, refreshToken, clearSession, setOverrideOrg } = useAuthStore();
  const {
    selectedTenantOrgId,
    selectedTenantOrgName,
    setSelectedTenantOrg,
  } = useAdminContextStore();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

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

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout', { refreshToken });
    } catch {
      // ignore
    }
    clearSession();
    navigate('/login');
  };

  const handleOpenUserApp = () => {
    setOverrideOrg(null);
    navigate('/app');
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] leading-tight transition-colors',
      isActive
        ? 'bg-[#141414] text-white font-semibold'
        : 'text-[#374151] font-medium hover:bg-[#EFEFEF] hover:text-[#141414]',
      collapsed && 'justify-center px-2'
    );

  // Prefer the permission-adjusted mode so its links (breadcrumb root) open a page this admin can use.
  const activeModeMeta =
    modes.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES[0];

  const renderSidebar = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[#FAFAFA]">
      <div className="h-12 border-b border-[#E5E5E5] px-3.5 flex items-center justify-between shrink-0">
        <Link to={modes[0]?.defaultPath ?? '/admin/overview'} className="flex items-center gap-2.5 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-[#141414] text-white flex items-center justify-center shrink-0">
            <Shield className="h-4 w-4 text-[#17823E]" />
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-[#141414] truncate leading-tight">
                Neqtra <span className="text-[#17823E]">Control</span>
              </p>
              <p className="text-[10px] text-[#6B7280] uppercase tracking-wider font-semibold truncate">
                {activeModeMeta.shortLabel} Mode
              </p>
            </div>
          )}
        </Link>
        {!isMobile && (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1 rounded-md text-[#6B7280] hover:bg-[#EAEAEA] hover:text-[#141414]"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      {isMobile && (
        <div className="px-2.5 pt-2.5 pb-1 border-b border-[#E5E5E5] space-y-1">
          <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            Operating Mode
          </p>
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleModeSwitch(m.id)}
                className={cn(
                  'px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors text-center',
                  contextMeta.mode === m.id
                    ? 'bg-[#141414] text-white'
                    : 'bg-white border border-[#E5E5E5] text-[#4B5563]'
                )}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>
        </div>
      )}

      <nav className="flex-1 px-2.5 py-2.5 space-y-3 overflow-y-auto">
        {activeSidebarGroups.map((group) => (
          <div key={group.heading} className="space-y-0.5">
            {(!collapsed || isMobile) && (
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {group.heading}
              </p>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={`${item.to}-${item.label}`}
                  to={item.to}
                  end={item.end}
                  title={collapsed && !isMobile ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={navClass}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-[#E5E5E5] p-2 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={handleOpenUserApp}
          title="Switch to User Dashboard"
          className={cn(
            'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-semibold text-[#141414] hover:bg-[#F3F4F6] transition-colors',
            collapsed && !isMobile && 'justify-center px-2'
          )}
        >
          <span className="flex items-center gap-2">
            <ArrowLeftRight className="h-3.5 w-3.5 text-[#17823E]" />
            {(!collapsed || isMobile) && 'User App'}
          </span>
          {(!collapsed || isMobile) && <span className="text-[10px] font-mono text-[#6B7280]">/app</span>}
        </button>

        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#141414] truncate">{user?.fullName}</p>
              <p className="text-[11px] text-[#6B7280] truncate">{user?.email}</p>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            title="Sign out"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-rose-50 hover:text-rose-700 transition-colors shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F9FB]">
      <aside
        className={cn(
          'hidden lg:flex flex-col sticky top-0 h-screen border-r border-[#E5E5E5] bg-[#FAFAFA] shrink-0 transition-all duration-150',
          collapsed ? 'w-16' : 'w-60'
        )}
      >
        {renderSidebar(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full bg-[#FAFAFA] border-r border-[#E5E5E5] relative">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3 right-3 p-1 text-[#6B7280]"
              aria-label="Close admin menu"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </div>
          <div className="flex-1 bg-[#141414]/30" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-clip">
        <ImpersonationBanner />

        <header className="bg-white border-b border-[#E5E5E5] sticky top-0 z-30">
          {/* Primary Utility Header */}
          <div className="h-12 px-4 lg:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-1.5 rounded-md text-[#4B5563] hover:bg-[#F3F4F6]"
                aria-label="Open admin menu"
              >
                <Menu className="h-4 w-4" />
              </button>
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

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                className="hidden sm:inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] text-xs text-[#6B7280] hover:text-[#141414] hover:border-[#D4D4D4]"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Quick jump</span>
                <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-[#E5E5E5] rounded">
                  ⌘K
                </kbd>
              </button>

              {healthQuery.data ? (
                <Link to="/admin/system-health" title="Inspect system health">
                  <Badge variant={healthQuery.data.redis?.connected === false ? 'warning' : 'success'}>
                    <Activity className="h-3 w-3" />
                    <span className="hidden sm:inline">
                      DB {healthQuery.data.database.latencyMs}ms ·{' '}
                    </span>
                    {healthQuery.data.redis?.connected ? 'Redis OK' : 'Redis Offline'}
                  </Badge>
                </Link>
              ) : (
                <Badge variant="neutral">Telemetry...</Badge>
              )}
            </div>
          </div>

          {/* Operating-Mode & Scope Context Strip */}
          <div className="px-4 lg:px-6 py-1.5 border-t border-[#F0F0F0] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Control Center Operating Mode"
              className="inline-flex items-center p-0.5 rounded-lg border border-[#E5E5E5] bg-white max-w-full overflow-x-auto"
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
                    className={cn(
                      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors',
                      active
                        ? 'bg-[#141414] text-white font-semibold'
                        : 'text-[#4B5563] font-medium hover:text-[#141414] hover:bg-[#F3F4F6]'
                    )}
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span className="sm:hidden">{m.shortLabel}</span>
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              {contextMeta.mode === 'tenant' ? (
                <div className="inline-flex items-center gap-2 max-w-full">
                  <span className="text-[11px] font-medium text-[#6B7280] hidden md:inline">
                    Tenant Scope:
                  </span>
                  <select
                    aria-label="Active Tenant Organization"
                    value={activeOrgId ?? ''}
                    onChange={(e) => handleOrgSelectChange(e.target.value)}
                    className="h-7 max-w-[220px] px-2 rounded-md border border-[#E5E5E5] bg-white text-[11px] font-medium text-[#141414]"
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
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E5E5E5] bg-white text-[11px] font-medium text-[#374151]">
                  <Globe className="h-3 w-3 text-[#17823E]" />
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

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>

      <Modal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        title="Command Palette — Control Center"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">
          <input
            autoFocus
            type="text"
            value={cmdQuery}
            onChange={(e) => setCmdQuery(e.target.value)}
            placeholder="Search Platform, Experience Studio, or Tenant Control..."
            className="w-full h-9 px-3 rounded-lg border border-[#E5E5E5] text-xs focus:outline-none focus:ring-2 focus:ring-[#17823E]/25"
          />
          <div className="max-h-80 overflow-y-auto divide-y divide-[#F5F5F5]">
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
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-xs text-[#141414] hover:bg-[#F5F5F5] rounded-md"
                >
                  <span className="flex items-center gap-2 font-medium min-w-0">
                    <Icon className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                    <span className="truncate">{item.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#4B5563] uppercase">
                      {modeShort}
                    </span>
                  </span>
                  <span className="text-[11px] font-mono text-[#9CA3AF] truncate max-w-[160px]">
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
