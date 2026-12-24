import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  UserCog,
  Inbox,
  Workflow,
  Target,
  CalendarClock,
  CalendarCheck,
  Plug,
  AppWindow,
  Mail,
  KeyRound,
  Wallet,
  Settings,
  Smartphone,
  HelpCircle,
  Shield,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  Building2,
  Folder,
  Check,
  Plus,
  Search,
  LogOut,
  Menu,
  X,
  BarChart3,
  Kanban,
  Users,
  BookOpen,
  PhoneCall,
  PhoneIncoming,
} from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import type { AuthUserDTO } from '@neqtra/types';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { useToastStore } from '../store/toast';
import { PhoneTabBar } from './PhoneTabBar';
import { useFreshProfile, useLogout } from '../hooks/useSession';
import { useAppRuntime } from '../hooks/useAppRuntime';
import { useRealtimeEvents } from '../hooks/useRealtimeEvents';
import { NotificationBell } from '../components/ui/NotificationBell';
import { GlobalThemeControl } from '../components/ui/GlobalThemeControl';
import { CommandPalette } from '../components/ui/CommandPalette';
import { CORBEL_SHELL_THEMES } from '../styles/corbel-shell-theme';
import { SetupChecklistWidget } from '../components/onboarding/SetupChecklistWidget';
import { Badge } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { VerifyEmailBanner } from '../components/VerifyEmailBanner';
import { TwoFactorCard } from '../components/settings/SecurityCards';
import { ImpersonationBanner } from '../components/admin/ImpersonationBanner';
import { TrialStatusModal } from '../components/billing/TrialStatusModal';
import { ThemeTokenScope } from '../components/experience/ThemeTokenProvider';

const PAGE_TITLES: Record<string, string> = {
  '': 'Dashboard',
  setup: 'Setup',
  inbox: 'Inbox',
  contacts: 'Contacts',
  leads: 'Leads',
  pipeline: 'Pipeline',
  team: 'Team',
  agents: 'Agents',
  knowledge: 'Knowledge base',
  integrations: 'Integrations',
  mailboxes: 'Mailboxes',
  meetings: 'Meetings',
  'meeting-reminders': 'Meeting reminders',
  automations: 'Workflows',
  'follow-ups': 'Follow-ups',
  analytics: 'Analytics',
  notifications: 'Notifications',
  billing: 'Billing',
  'api-keys': 'API keys',
  settings: 'Settings',
};

const SIDEBAR_THEME: Record<
  string,
  {
    bg: string;
    border: string;
    divider: string;
    activeBg: string;
    activeText: string;
    activeIcon: string;
    hoverBg: string;
    accentSoft: string;
    accentText: string;
    text: string;
    muted: string;
    tooltipBg: string;
    tooltipDot: string;
  }
> = {
  pastel: {
    bg: 'linear-gradient(180deg, rgba(244,248,252,0.96) 0%, rgba(241,248,245,0.96) 55%, rgba(249,243,242,0.96) 100%)',
    border: 'rgba(20,32,42,0.09)',
    divider: 'rgba(20,32,42,0.07)',
    activeBg: '#14202a',
    activeText: '#f3f7f8',
    activeIcon: '#a7e1ca',
    hoverBg: 'rgba(20,32,42,0.055)',
    accentSoft: '#d6e8f5',
    accentText: '#1d5578',
    text: '#14202a',
    muted: '#4c5a65',
    tooltipBg: '#14202a',
    tooltipDot: '#a7e1ca',
  },
  sage: {
    bg: 'linear-gradient(180deg, rgba(241,246,241,0.97) 0%, rgba(246,245,235,0.96) 55%, rgba(235,244,239,0.97) 100%)',
    border: 'rgba(35,74,58,0.12)',
    divider: 'rgba(35,74,58,0.08)',
    activeBg: '#234a3a',
    activeText: '#f3f7f5',
    activeIcon: '#bfe0c4',
    hoverBg: 'rgba(35,74,58,0.065)',
    accentSoft: '#dcede3',
    accentText: '#245640',
    text: '#162b22',
    muted: '#445e53',
    tooltipBg: '#234a3a',
    tooltipDot: '#bfe0c4',
  },
  ocean: {
    bg: 'linear-gradient(180deg, rgba(236,244,250,0.97) 0%, rgba(235,246,247,0.96) 100%)',
    border: 'rgba(23,63,95,0.12)',
    divider: 'rgba(23,63,95,0.08)',
    activeBg: '#173f5f',
    activeText: '#f2f7fb',
    activeIcon: '#9fcbef',
    hoverBg: 'rgba(23,63,95,0.065)',
    accentSoft: '#d6e9f8',
    accentText: '#173f5f',
    text: '#122a3d',
    muted: '#455e72',
    tooltipBg: '#173f5f',
    tooltipDot: '#9fcbef',
  },
  mono: {
    bg: 'linear-gradient(180deg, #f7f7f5 0%, #f3f3f1 100%)',
    border: 'rgba(18,18,18,0.1)',
    divider: 'rgba(18,18,18,0.075)',
    activeBg: '#121212',
    activeText: '#f6f6f4',
    activeIcon: '#e2e2de',
    hoverBg: 'rgba(18,18,18,0.06)',
    accentSoft: '#e4e4e1',
    accentText: '#121212',
    text: '#121212',
    muted: '#4f4f4c',
    tooltipBg: '#121212',
    tooltipDot: '#e2e2de',
  },
};

function readCorbelPalette(): string {
  try {
    const raw = localStorage.getItem('neqtra_corbel_palette');
    if (raw && raw in SIDEBAR_THEME) return raw;
  } catch {
    // ignore storage errors
  }
  return 'pastel';
}

export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  // D19: a distinct tab title per page.
  useEffect(() => {
    const section = location.pathname.split('/')[2] ?? '';
    document.title = `${PAGE_TITLES[section] ?? 'Dashboard'} · Neqtra AI`;
  }, [location.pathname]);
  // Public pages don't set a title, so leaving the dashboard restores the site's default.
  useEffect(() => () => void (document.title = 'Neqtra AI — Your AI Sales Team. Always On.'), []);
  const {
    user,
    activeOrgId,
    activeWorkspaceId,
    overrideOrg,
    setUser,
    setActiveOrg,
    setActiveWorkspace,
    setOverrideOrg,
  } = useAuthStore();

  const isLeadsSectionActive = [
    '/app/leads',
    '/app/pipeline',
    '/app/contacts',
    '/app/meetings',
    '/app/follow-ups',
  ].some((p) => location.pathname.startsWith(p));
  const isIntegrationsSectionActive = [
    '/app/integrations',
    '/app/mailboxes',
    '/app/knowledge',
    '/app/api-keys',
  ].some((p) => location.pathname.startsWith(p));

  const [collapsed, setCollapsed] = useState(false);
  const [sidebarTip, setSidebarTip] = useState<{ label: string; top: number; left: number } | null>(
    null
  );
  const [tipPalette, setTipPalette] = useState<string>(readCorbelPalette);

  useEffect(() => {
    const syncPalette = (ev?: Event) => {
      const custom = ev as CustomEvent<string> | undefined;
      if (custom?.detail && custom.detail in SIDEBAR_THEME) {
        setTipPalette(custom.detail);
      } else {
        setTipPalette(readCorbelPalette());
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
    // Prevent duplicate native browser tooltip while keeping label stored for future hovers
    if (item.hasAttribute('title')) {
      item.setAttribute('data-tip', label);
      item.removeAttribute('title');
    }
    const rect = item.getBoundingClientRect();
    setSidebarTip({ label, top: rect.top + rect.height / 2, left: rect.right + 12 });
  };

  const hideSidebarTip = () => setSidebarTip(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsTz, setNewWsTz] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState<string[]>([]);
  const pushToast = useToastStore((s) => s.push);
  const [helpOpen, setHelpOpen] = useState(false);
  const [leadsOpen, setLeadsOpen] = useState(isLeadsSectionActive);
  const [integrationsOpen, setIntegrationsOpen] = useState(isIntegrationsSectionActive);

  useEffect(() => {
    if (isLeadsSectionActive) setLeadsOpen(true);
    if (isIntegrationsSectionActive) setIntegrationsOpen(true);
  }, [isLeadsSectionActive, isIntegrationsSectionActive]);

  const wsMenuRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useRealtimeEvents();
  useFreshProfile();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setWsMenuOpen(false);
        setHelpOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
      if (helpRef.current && !helpRef.current.contains(e.target as Node)) {
        setHelpOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  const activeOrg =
    overrideOrg ??
    user?.organizations.find((o) => o.id === activeOrgId) ??
    user?.organizations[0];
  const activeWorkspace = activeOrg?.workspaces.find((w) => w.id === activeWorkspaceId) ?? null;

  const runtimeQuery = useAppRuntime();

  const runtimeFlags = runtimeQuery.data?.flags ?? {};
  const runtimeOrg = runtimeQuery.data?.organization;
  const effectiveExperience = runtimeQuery.data?.effectiveExperience;
  const navCfgByRoute = new Map(
    (effectiveExperience?.appExperience.navigation ?? []).map((n) => [n.route, n])
  );
  const navLabel = (route: string, fallback: string) =>
    navCfgByRoute.get(route as never)?.label ?? fallback;
  const navVisible = (route: string) => navCfgByRoute.get(route as never)?.visible !== false;
  const checklistVisible = effectiveExperience?.appExperience.onboarding.checklistVisible !== false;
  const visibleAnnouncements = (effectiveExperience?.announcements ?? []).filter(
    (a) => !dismissedAnnouncementIds.includes(a.id)
  );

  const createWorkspaceMutation = useMutation({
    mutationFn: () =>
      api.post<{ id: string; name: string }>('/workspaces', {
        name: newWsName.trim(),
        timezone: newWsTz.trim() || 'UTC',
      }),
    onSuccess: async (ws) => {
      const profile = await api.get<{ user: AuthUserDTO }>('/auth/me');
      if (profile?.user) setUser(profile.user);
      setActiveWorkspace(ws.id);
      setNewWsName('');
      setCreateWsOpen(false);
      pushToast({ title: `Workspace "${ws.name}" created`, variant: 'success' });
    },
    onError: () => {
      pushToast({ title: 'Could not create workspace', variant: 'error' });
    },
  });
  const aiAgentsEnabled = runtimeFlags.ai_agents_enabled?.enabled !== false;
  const workflowsEnabled = runtimeFlags.workflows_enabled?.enabled !== false;
  const billingEnabled = runtimeFlags.billing_enabled?.enabled !== false;
  const apiKeysEnabled = runtimeFlags.api_keys_enabled?.enabled !== false;
  const maintenanceMode = Boolean(runtimeFlags.maintenance_mode?.enabled);
  const platformBanner = runtimeFlags.platform_banner?.enabled
    ? runtimeFlags.platform_banner.description
    : null;
  const isSuspended = runtimeOrg?.status === 'SUSPENDED';

  const isDisabledRoute =
    (!aiAgentsEnabled &&
      (location.pathname.startsWith('/app/agents') ||
        location.pathname.startsWith('/app/knowledge'))) ||
    (!workflowsEnabled &&
      (location.pathname.startsWith('/app/automations') ||
        location.pathname.startsWith('/app/follow-ups'))) ||
    (!billingEnabled && location.pathname.startsWith('/app/billing')) ||
    (!apiKeysEnabled && location.pathname.startsWith('/app/api-keys'));

  const handleLogout = useLogout();
  const sb = SIDEBAR_THEME[tipPalette] ?? SIDEBAR_THEME.pastel;

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `group flex items-center ${
      collapsed ? 'justify-center px-0 h-10 w-10 mx-auto' : 'justify-between gap-2.5 px-3 py-2'
    } rounded-full text-[13px] transition-all duration-150 ${
      isActive
        ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold shadow-[0_8px_18px_-10px_rgba(20,32,42,0.55)] [&_svg]:text-[var(--sb-active-icon)]'
        : 'text-[var(--sb-text)] font-medium hover:bg-[var(--sb-hover-bg)] [&_svg]:text-[var(--sb-muted)] group-hover:[&_svg]:text-[var(--sb-text)]'
    }`;

  const subLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-xl text-[12.5px] transition-all duration-150 ${
      isActive
        ? 'bg-[var(--sb-accent-soft)] text-[var(--sb-accent-text)] font-semibold [&_svg]:text-[var(--sb-accent-text)]'
        : 'text-[var(--sb-muted)] font-medium hover:bg-[var(--sb-hover-bg)] hover:text-[var(--sb-text)]'
    }`;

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
  } as React.CSSProperties;

  const sidebarContent = (
    <div className="flex flex-col h-full backdrop-blur-md" style={sidebarStyle}>
      {/* Top Workspace Switcher Header */}
      <div
        ref={wsMenuRef}
        style={{ borderBottomColor: sb.divider }}
        className={`relative h-14 border-b flex items-center shrink-0 ${
          collapsed ? 'justify-center px-2' : 'justify-between px-3 gap-1.5'
        }`}
      >
        <button
          type="button"
          onClick={() => (collapsed ? setCollapsed(false) : setWsMenuOpen((v) => !v))}
          className={`flex items-center gap-2.5 min-w-0 rounded-lg transition-colors ${
            collapsed ? 'justify-center h-9 w-9 p-0 hover:bg-[#F1F3F6]' : 'flex-1 px-1.5 py-1.5 hover:bg-[#F1F3F6]'
          }`}
          title={collapsed ? 'Expand sidebar' : (activeWorkspace?.name ?? activeOrg?.name ?? 'Neqtra AI')}
        >
          <img
            src="/icons/icon-green-192.png"
            alt="Neqtra AI"
            style={{
              filter:
                CORBEL_SHELL_THEMES[tipPalette as keyof typeof CORBEL_SHELL_THEMES]?.logoFilter ??
                CORBEL_SHELL_THEMES.pastel.logoFilter,
            }}
            className="h-8 w-8 rounded-lg object-contain shrink-0 transition-[filter] duration-300"
          />
          {!collapsed && (
            <>
              <span className="font-display font-semibold text-sm tracking-tight text-[#111827] truncate flex-1 text-left">
                {activeWorkspace ? activeWorkspace.name : 'Master View (All)'}
              </span>
              <ChevronsUpDown className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setWsMenuOpen(false);
            setCollapsed((c) => !c);
          }}
          className={
            collapsed
              ? 'hidden lg:flex absolute -right-3 top-1/2 -translate-y-1/2 z-50 h-6 w-6 items-center justify-center rounded-full bg-white border border-[var(--sb-divider)] shadow-[0_6px_14px_-6px_rgba(20,32,42,0.35)] text-[var(--sb-text)] hover:bg-[var(--sb-active-bg)] hover:text-[var(--sb-active-text)] hover:border-transparent cursor-pointer transition-all'
              : 'hidden lg:flex h-7 w-7 items-center justify-center text-[var(--sb-muted)] hover:text-[var(--sb-text)] hover:bg-[var(--sb-hover-bg)] rounded-full shrink-0 cursor-pointer transition-colors'
          }
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        {/* Workspace Dropdown Popover */}
        {wsMenuOpen && !collapsed && (
          <div className="absolute left-3 top-[52px] w-[236px] z-50 rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_12px_32px_rgba(16,24,40,0.12)] py-2">
            {/* Master View (All) */}
            <button
              type="button"
              onClick={() => {
                setActiveWorkspace(null);
                setWsMenuOpen(false);
              }}
              className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB] transition-colors"
            >
              <span className="flex items-center gap-2.5 truncate">
                <Building2 className="h-4 w-4 text-[#6B7280] shrink-0" />
                Master View (All)
              </span>
              {!activeWorkspaceId && <Check className="h-3.5 w-3.5 text-[#111827] shrink-0" />}
            </button>

            <div className="my-1.5 border-t border-[#F1F3F6]" />

            <p className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Workspaces
            </p>

            <div className="max-h-48 overflow-y-auto">
              {(activeOrg?.workspaces ?? []).map((ws, idx) => {
                const selected = activeWorkspaceId === ws.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      setActiveWorkspace(ws.id);
                      setWsMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB] transition-colors"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Folder className="h-4 w-4 text-[#6B7280] shrink-0" />
                      <span className="truncate">{ws.name}</span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {idx === 0 && (
                        <span className="rounded-full border border-[#E5E7EB] bg-[#FAFAFB] px-2 py-0.5 text-[10px] font-medium text-[#374151]">
                          Default
                        </span>
                      )}
                      {selected && <Check className="h-3.5 w-3.5 text-[#111827]" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="my-1.5 border-t border-[#F1F3F6]" />

            <button
              type="button"
              onClick={() => {
                setWsMenuOpen(false);
                setMobileMenuOpen(false);
                setCreateWsOpen(true);
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 text-xs font-medium text-[#6B7280] hover:text-[#111827] hover:bg-[#F8F9FB] transition-colors"
            >
              <Plus className="h-4 w-4" />
              Create Workspace
            </button>
          </div>
        )}
      </div>

      {/* Main Scrollable Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-3.5 space-y-1">
        {/* Setup Checklist Card */}
        {!collapsed && checklistVisible && (
          <div className="mb-3">
            <SetupChecklistWidget onNavigate={() => setMobileMenuOpen(false)} />
          </div>
        )}

        {/* Primary Items */}
        {navVisible('/app') && (
          <NavLink
            to="/app"
            end
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? navLabel('/app', 'Dashboard') : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <LayoutGrid className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">{navLabel('/app', 'Dashboard')}</span>}
            </span>
          </NavLink>
        )}

        {aiAgentsEnabled && navVisible('/app/agents') && (
          <NavLink
            to="/app/agents"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? navLabel('/app/agents', 'All inbox agents') : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <UserCog className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">{navLabel('/app/agents', 'All inbox agents')}</span>}
            </span>
          </NavLink>
        )}

        {navVisible('/app/inbox') && (
          <NavLink
            to="/app/inbox"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? navLabel('/app/inbox', 'Unified Inbox') : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Inbox className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">{navLabel('/app/inbox', 'Unified Inbox')}</span>}
            </span>
          </NavLink>
        )}

        {workflowsEnabled && navVisible('/app/automations') && (
          <NavLink
            to="/app/automations"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? navLabel('/app/automations', 'Workflows') : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Workflow className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">{navLabel('/app/automations', 'Workflows')}</span>}
            </span>
            {!collapsed && (navCfgByRoute.get('/app/automations')?.badge ?? 'NEW') && (
              <span className="rounded-full bg-[#111827] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase shrink-0">
                {navCfgByRoute.get('/app/automations')?.badge ?? 'NEW'}
              </span>
            )}
          </NavLink>
        )}

        <NavLink
          to="/app/receptionist"
          onClick={() => setMobileMenuOpen(false)}
          className={navLinkClass}
          title={collapsed ? 'AI Receptionist' : undefined}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <PhoneIncoming className="h-4 w-4 text-[#374151] shrink-0" />
            {!collapsed && <span className="truncate">AI Receptionist</span>}
          </span>
        </NavLink>

        {navVisible('/app/smart-dialer') && (
          <NavLink
            to="/app/smart-dialer"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? navLabel('/app/smart-dialer', 'Smart Dialer') : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <PhoneCall className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">{navLabel('/app/smart-dialer', 'Smart Dialer')}</span>}
            </span>
          </NavLink>
        )}

        {/* Leads Expandable Group */}
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => {
              if (collapsed) {
                navigate('/app/leads');
              } else {
                setLeadsOpen((v) => !v);
              }
            }}
            className={`flex items-center ${
              collapsed ? 'justify-center px-0 h-9 w-9 mx-auto' : 'w-full justify-between gap-2.5 px-3 py-2'
            } rounded-full text-[13px] font-medium transition-colors ${
              isLeadsSectionActive && !leadsOpen
                ? 'bg-[#EFEFF2] text-[#111827] font-semibold'
                : 'text-[#1F2937] hover:bg-[#F4F5F7]'
            }`}
            title={collapsed ? 'Leads' : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Target className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">Leads</span>}
            </span>
            {!collapsed &&
              (leadsOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-[#6B7280]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[#6B7280]" />
              ))}
          </button>

          {!collapsed && leadsOpen && (
            <div className="ml-5 mt-1 pl-3 border-l border-[#E5E7EB] space-y-0.5">
              <NavLink
                to="/app/leads"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Target className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  All leads
                </span>
              </NavLink>
              <NavLink
                to="/app/pipeline"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Kanban className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Pipeline
                </span>
              </NavLink>
              <NavLink
                to="/app/contacts"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Users className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Contacts
                </span>
              </NavLink>
              <NavLink
                to="/app/follow-ups"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <CalendarClock className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Follow-ups
                </span>
              </NavLink>
              <NavLink
                to="/app/meetings"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <CalendarCheck className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Bookings
                </span>
              </NavLink>
            </div>
          )}
        </div>

        {/* Integrations Expandable Group */}
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => {
              if (collapsed) {
                navigate('/app/integrations');
              } else {
                setIntegrationsOpen((v) => !v);
              }
            }}
            className={`flex items-center ${
              collapsed ? 'justify-center px-0 h-9 w-9 mx-auto' : 'w-full justify-between gap-2.5 px-3 py-2'
            } rounded-full text-[13px] font-medium transition-colors ${
              isIntegrationsSectionActive && !integrationsOpen
                ? 'bg-[#EFEFF2] text-[#111827] font-semibold'
                : 'text-[#1F2937] hover:bg-[#F4F5F7]'
            }`}
            title={collapsed ? 'Integrations' : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Plug className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">Integrations</span>}
            </span>
            {!collapsed &&
              (integrationsOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-[#6B7280]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[#6B7280]" />
              ))}
          </button>

          {!collapsed && integrationsOpen && (
            <div className="ml-5 mt-1 pl-3 border-l border-[#E5E7EB] space-y-0.5">
              <NavLink
                to="/app/integrations"
                end
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <AppWindow className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Apps
                </span>
              </NavLink>
              <NavLink
                to="/app/mailboxes"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Mail className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Mailboxes
                </span>
              </NavLink>
              {aiAgentsEnabled && (
                <NavLink
                  to="/app/knowledge"
                  onClick={() => setMobileMenuOpen(false)}
                  className={subLinkClass}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <BookOpen className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                    Knowledge Base
                  </span>
                </NavLink>
              )}
              {apiKeysEnabled && (
                <NavLink
                  to="/app/api-keys"
                  onClick={() => setMobileMenuOpen(false)}
                  className={subLinkClass}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <KeyRound className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                    MCP &amp; API
                  </span>
                  <span className="rounded-full bg-[#111827] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase shrink-0">
                    NEW
                  </span>
                </NavLink>
              )}
            </div>
          )}
        </div>

        {/* Analytics & Team */}
        <NavLink
          to="/app/analytics"
          onClick={() => setMobileMenuOpen(false)}
          className={navLinkClass}
          title={collapsed ? 'Analytics' : undefined}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <BarChart3 className="h-4 w-4 text-[#374151] shrink-0" />
            {!collapsed && <span className="truncate">Analytics</span>}
          </span>
        </NavLink>

        <NavLink
          to="/app/team"
          onClick={() => setMobileMenuOpen(false)}
          className={navLinkClass}
          title={collapsed ? 'Team' : undefined}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Users className="h-4 w-4 text-[#374151] shrink-0" />
            {!collapsed && <span className="truncate">Team</span>}
          </span>
        </NavLink>

        {user?.isPlatformAdmin && (
          <NavLink
            to="/admin"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? 'Super Admin' : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Shield className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">Super Admin</span>}
            </span>
          </NavLink>
        )}
      </nav>

      {/* Bottom Footer Section */}
      <div
        style={{ borderTopColor: sb.divider }}
        className="border-t px-3 py-2.5 space-y-1 shrink-0"
      >
        {billingEnabled && (
          <NavLink
            to="/app/billing"
            onClick={() => setMobileMenuOpen(false)}
            className={navLinkClass}
            title={collapsed ? 'Billing' : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Wallet className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">Billing</span>}
            </span>
          </NavLink>
        )}

        <NavLink
          to="/app/settings"
          onClick={() => setMobileMenuOpen(false)}
          className={navLinkClass}
          title={collapsed ? 'Settings' : undefined}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Settings className="h-4 w-4 text-[#374151] shrink-0" />
            {!collapsed && <span className="truncate">Settings</span>}
          </span>
        </NavLink>

        <NavLink
          to="/app/phone"
          onClick={() => setMobileMenuOpen(false)}
          className={navLinkClass}
          title={collapsed ? 'Phone app' : undefined}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="h-4 w-4 text-[#374151] shrink-0" />
            {!collapsed && <span className="truncate">Phone app</span>}
          </span>
        </NavLink>

        {/* Help Item with Popover */}
        <div ref={helpRef} className="relative">
          <button
            type="button"
            onClick={() => setHelpOpen((v) => !v)}
            className={`flex items-center ${
              collapsed ? 'justify-center px-0 h-9 w-9 mx-auto' : 'w-full justify-between gap-2.5 px-3 py-2'
            } rounded-full text-[13px] font-medium text-[#1F2937] hover:bg-[#F4F5F7] transition-colors`}
            title={collapsed ? 'Help' : undefined}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <HelpCircle className="h-4 w-4 text-[#374151] shrink-0" />
              {!collapsed && <span className="truncate">Help</span>}
            </span>
            {!collapsed && <ChevronRight className="h-3.5 w-3.5 text-[#6B7280]" />}
          </button>

          {helpOpen && (
            <div className="absolute left-0 bottom-full mb-2 lg:left-full lg:bottom-0 lg:mb-0 lg:ml-2 w-56 rounded-xl border border-[#E5E7EB] bg-white shadow-[0_12px_32px_rgba(16,24,40,0.12)] py-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  setHelpOpen(false);
                  navigate('/app/setup');
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB]"
              >
                Guided Setup Wizard
              </button>
              <button
                type="button"
                onClick={() => {
                  setHelpOpen(false);
                  setCmdOpen(true);
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB] flex items-center justify-between"
              >
                <span>Command Search</span>
                <kbd className="font-mono text-[10px] text-[#6B7280]">⌘K</kbd>
              </button>
              <Link
                to="/app/support"
                onClick={() => setHelpOpen(false)}
                className="block px-3.5 py-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB]"
              >
                Contact Support
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Sign Out Footer */}
      <div style={{ borderTopColor: sb.divider }} className="border-t px-3 py-2.5 shrink-0">
        <button
          type="button"
          onClick={handleLogout}
          title="Sign out"
          aria-label="Sign out"
          className={`flex items-center ${
            collapsed
              ? 'justify-center h-10 w-10 mx-auto px-0'
              : 'w-full justify-start gap-2.5 px-3 py-2'
          } rounded-full text-[13px] font-medium text-[var(--sb-muted)] hover:bg-[#FEE2E2]/80 hover:text-[#B91C1C] transition-colors`}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!collapsed && <span className="truncate">Sign out</span>}
        </button>
      </div>
    </div>
  );

  const isInboxRoute = location.pathname.startsWith('/app/inbox');

  return (
    <ThemeTokenScope
      tokens={effectiveExperience?.brandTokens}
      className={`${
        isInboxRoute ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      } flex bg-[#F8F9FB]`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-[#111827] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Desktop Sidebar */}
      <aside
        onMouseOver={(e) => showSidebarTip(e.target)}
        onMouseLeave={hideSidebarTip}
        onFocus={(e) => showSidebarTip(e.target)}
        onBlur={hideSidebarTip}
        onClick={hideSidebarTip}
        style={{ borderRightColor: sb.border }}
        className={`hidden lg:flex flex-col sticky top-0 h-screen border-r shrink-0 transition-all duration-200 z-40 shadow-[8px_0_32px_-24px_rgba(20,32,42,0.22)] ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        {sidebarContent}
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

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#FAFAFA] border-r border-[#E5E7EB] h-full shadow-elevated relative">
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-3.5 right-3 p-1 text-[#6B7280] z-10"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
          <div className="flex-1 bg-[#111827]/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div
        data-palette={tipPalette}
        style={
          {
            '--app-banner-bg':
              CORBEL_SHELL_THEMES[tipPalette as keyof typeof CORBEL_SHELL_THEMES]?.bannerBg ??
              CORBEL_SHELL_THEMES.pastel.bannerBg,
          } as React.CSSProperties
        }
        className="flex-1 flex flex-col min-w-0 min-h-0 app-corbel-shell cb-scope cb-mesh-backdrop"
      >
        {/* Top Utility Bar */}
        <header
          style={{
            background: sb.bg,
            borderBottomColor: sb.border,
            '--sb-active-bg': sb.activeBg,
            '--sb-active-text': sb.activeText,
            '--sb-hover-bg': sb.hoverBg,
            '--sb-text': sb.text,
            '--sb-muted': sb.muted,
          } as React.CSSProperties}
          className={`h-14 shrink-0 backdrop-blur-md border-b px-3 ${
            collapsed ? 'lg:pl-7 lg:pr-6' : 'lg:px-6'
          } flex items-center justify-between gap-2 sticky top-0 z-30 transition-all duration-200`}
        >
          {/* Centered mobile logo */}
          <Link
            to="/app"
            className="lg:hidden absolute left-1/2 -translate-x-1/2 inline-flex items-center pointer-events-auto z-10"
          >
            <img
              src="/neqtra-logo.png"
              alt="Neqtra AI"
              className="h-5 w-auto object-contain"
            />
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-8 w-8 rounded-full flex items-center justify-center text-[var(--sb-muted)] hover:bg-[var(--sb-hover-bg)] shrink-0"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Compact mobile theme control on left to keep centered logo completely clear */}
            <div className="lg:hidden">
              <GlobalThemeControl align="left" compact />
            </div>

            <div className="hidden lg:flex items-center gap-2 min-w-0">
              {user && user.organizations.length > 1 && (
                <select
                  aria-label="Select organization"
                  value={activeOrgId ?? ''}
                  onChange={(e) => setActiveOrg(e.target.value)}
                  style={{ borderColor: sb.border, color: sb.text }}
                  className="text-xs font-semibold bg-white/80 border rounded-full px-3 py-1.5 focus:outline-none max-w-[160px] truncate"
                >
                  {user.organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              )}

              {activeOrg && (
                <span
                  style={{ backgroundColor: sb.accentSoft, color: sb.accentText }}
                  className="inline-flex items-center rounded-full px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider"
                >
                  {activeOrg.role.replace('_', ' ')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {billingEnabled && runtimeOrg && (
              <Link
                to="/app/billing"
                style={{ borderColor: sb.border, color: sb.text }}
                className="hidden lg:inline-flex items-center gap-2 h-8 px-3.5 rounded-full border bg-white/80 hover:bg-white text-xs font-medium shadow-[0_2px_8px_-4px_rgba(20,32,42,0.18)] transition-colors"
                title="View plan & credits"
              >
                <span className="font-semibold">{runtimeOrg.planName ?? 'Trial Plan'}</span>
                <span style={{ backgroundColor: sb.divider }} className="h-3.5 w-px" />
                <span style={{ color: sb.accentText }} className="tabular-nums font-bold">
                  {runtimeOrg.creditsRemaining ?? 0} credits
                </span>
              </Link>
            )}

            {user?.isPlatformAdmin && (
              <Link
                to="/admin"
                style={{ backgroundColor: sb.activeBg, color: sb.activeText }}
                className="hidden lg:inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold shadow-sm hover:opacity-90 transition-opacity"
              >
                <Shield className="h-3.5 w-3.5" style={{ color: sb.activeIcon }} />
                <span>Admin</span>
              </Link>
            )}

            <button
              onClick={() => setCmdOpen(true)}
              style={{ borderColor: sb.border, color: sb.muted }}
              className="hidden lg:flex items-center gap-2 h-8 px-3.5 rounded-full bg-white/75 hover:bg-white border text-xs shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)] transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search...</span>
              <kbd
                style={{ borderColor: sb.divider, color: sb.muted }}
                className="ml-1 font-mono text-[10px] bg-white/90 px-1.5 py-0.5 rounded-md border"
              >
                ⌘K
              </kbd>
            </button>

            <div className="hidden lg:block">
              <GlobalThemeControl />
            </div>

            <NotificationBell />

            {/* User Profile Dropdown */}
            <div
              ref={userMenuRef}
              style={{ borderLeftColor: sb.divider }}
              className="relative lg:pl-2 lg:ml-0.5 lg:border-l"
            >
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center justify-center lg:gap-2 h-8 w-8 lg:h-auto lg:w-auto rounded-full p-0 lg:py-1 lg:pl-1 lg:pr-2.5 bg-white/80 hover:bg-white border shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)] transition-colors"
                style={{ borderColor: sb.border }}
                aria-label="User menu"
              >
                <div
                  style={{ backgroundColor: sb.activeBg, color: sb.activeText }}
                  className="h-7 w-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0"
                >
                  {user?.fullName?.charAt(0).toUpperCase() ?? 'U'}
                </div>
                <span
                  style={{ color: sb.text }}
                  className="hidden lg:inline text-xs font-semibold max-w-[120px] truncate"
                >
                  {user?.fullName}
                </span>
                <ChevronDown style={{ color: sb.muted }} className="h-3.5 w-3.5 hidden lg:inline" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white/95 backdrop-blur-md border border-[var(--cb-line,rgba(20,32,42,0.1))] rounded-2xl shadow-[0_20px_48px_-18px_rgba(20,40,56,0.34)] py-1.5 z-50 animate-scale-in">
                  <div className="px-3.5 py-2 border-b border-[#F1F3F6]">
                    <p className="text-xs font-semibold text-[#111827] truncate">{user?.fullName}</p>
                    <p className="text-[11px] text-[#6B7280] truncate">{user?.email}</p>
                  </div>
                  <Link
                    to="/app/settings"
                    onClick={() => setUserMenuOpen(false)}
                    className="block px-3.5 py-2 text-xs text-[#111827] hover:bg-[#F1F3F6]"
                  >
                    Settings
                  </Link>
                  {billingEnabled && (
                    <Link
                      to="/app/billing"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-3.5 py-2 text-xs text-[#111827] hover:bg-[#F1F3F6]"
                    >
                      Billing &amp; Credits
                    </Link>
                  )}
                  {user?.isPlatformAdmin && (
                    <Link
                      to="/admin"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-3.5 py-2 text-xs text-[#059669] font-medium hover:bg-[#F1F3F6]"
                    >
                      Super Admin Console
                    </Link>
                  )}
                  <div className="my-1 border-t border-[#F1F3F6]" />
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      handleLogout();
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-[#DC2626] hover:bg-rose-50"
                  >
                    Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <ImpersonationBanner />
        <VerifyEmailBanner />
        {overrideOrg && (
          <div className="bg-[#111827] text-white px-4 lg:px-6 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Admin Override Mode:</strong> Inspecting tenant{' '}
              <span className="font-mono text-[#10B981]">{overrideOrg.name}</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOverrideOrg(null)}
                className="underline text-[#D1D5DB] hover:text-white"
              >
                Reset to my org
              </button>
              <Link
                to="/admin/organizations"
                onClick={() => setOverrideOrg(null)}
                className="px-2.5 py-1 rounded bg-white text-[#111827] font-semibold"
              >
                Back to Admin
              </Link>
            </div>
          </div>
        )}

        {platformBanner && (
          <div className="bg-[#EFF6FF] border-b border-[#BFDBFE] text-[#1E40AF] px-4 lg:px-6 py-2 text-xs font-medium">
            {platformBanner}
          </div>
        )}

        {visibleAnnouncements.map((ann) => (
          <div
            key={ann.id}
            className={`border-b px-4 lg:px-6 py-2 text-xs flex items-center justify-between gap-3 ${
              ann.variant === 'maintenance'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : ann.variant === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold shrink-0">{ann.title}:</span>
              <span className="truncate">{ann.message}</span>
              {ann.ctaLabel && ann.ctaPath && (
                <Link to={ann.ctaPath} className="font-semibold underline shrink-0">
                  {ann.ctaLabel}
                </Link>
              )}
            </div>
            {ann.dismissible && (
              <button
                type="button"
                onClick={() => setDismissedAnnouncementIds((prev) => [...prev, ann.id])}
                className="text-[11px] opacity-70 hover:opacity-100 shrink-0"
              >
                Dismiss
              </button>
            )}
          </div>
        ))}

        {(isSuspended || maintenanceMode) && !user?.isPlatformAdmin ? (
          <main id="main-content" tabIndex={-1} className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-white border border-[#E5E7EB] rounded-2xl p-6 text-center space-y-3 shadow-card">
              <div className="h-10 w-10 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
                <Shield className="h-5 w-5" />
              </div>
              <h2 className="text-base font-display font-bold text-[#111827]">
                {isSuspended ? 'Workspace Suspended' : 'Scheduled Maintenance'}
              </h2>
              <p className="text-xs text-[#6B7280] leading-relaxed">
                {isSuspended
                  ? `Access to ${runtimeOrg?.name ?? 'this organization'} has been temporarily suspended by a Platform Administrator. Your data remains preserved.`
                  : 'Neqtra AI is currently undergoing scheduled maintenance. Please check back shortly.'}
              </p>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111827] text-white text-xs font-medium"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            </div>
          </main>
        ) : isDisabledRoute && !user?.isPlatformAdmin ? (
          <main id="main-content" tabIndex={-1} className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-white border border-[#E5E7EB] rounded-2xl p-6 text-center space-y-3 shadow-card">
              <h2 className="text-base font-display font-bold text-[#111827]">
                Module Disabled
              </h2>
              <p className="text-xs text-[#6B7280]">
                This module has been disabled by your Platform Administrator via feature flags.
              </p>
              <Link
                to="/app"
                className="inline-flex items-center px-4 py-2 rounded-lg bg-[#111827] text-white text-xs font-medium"
              >
                Return to Dashboard
              </Link>
            </div>
          </main>
        ) : (
          <main
            id="main-content"
            tabIndex={-1}
            className={
              isInboxRoute
                ? 'flex-1 min-h-0 w-full overflow-hidden'
                : 'flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto'
            }
          >
            {activeOrg?.requireTwoFactor && !user?.twoFactorEnabled && !user?.impersonation ? (
              <TwoFactorCard why={`${activeOrg.name} asks everyone to use two-step sign-in. Turn it on to continue.`} />
            ) : (
              <Outlet />
            )}
          </main>
        )}
        <PhoneTabBar onMenu={() => setMobileMenuOpen(true)} />
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      <TrialStatusModal />

      <Modal
        open={createWsOpen}
        onClose={() => setCreateWsOpen(false)}
        title="Create Client Workspace"
        description="Each workspace isolates its own agents, knowledge base, mailboxes, and calendars."
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setCreateWsOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={createWorkspaceMutation.isPending}
              disabled={newWsName.trim().length < 2}
              onClick={() => createWorkspaceMutation.mutate()}
            >
              Create Workspace
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Workspace Name"
            placeholder="Acme Corp Outbound"
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
          />
          <Input
            label="Timezone"
            placeholder="UTC"
            value={newWsTz}
            onChange={(e) => setNewWsTz(e.target.value)}
          />
        </div>
      </Modal>
    </ThemeTokenScope>
  );
}
