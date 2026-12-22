import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  LayoutGrid,
  UserCog,
  Inbox,
  Workflow,
  Target,
  CalendarClock,
  BellRing,
  Plug,
  AppWindow,
  Mail,
  KeyRound,
  Wallet,
  Settings,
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
  Bell,
  LogOut,
  Menu,
  X,
  BarChart3,
  Kanban,
  Users,
  BookOpen,
} from 'lucide-react';
import type { AuthUserDTO, EffectiveAppExperienceDTO } from '@neqtra/types';
import { useAuthStore } from '../store/auth';
import { api } from '../lib/api';
import { useRealtimeEvents } from '../hooks/useRealtimeEvents';
import { CommandPalette } from '../components/ui/CommandPalette';
import { SetupChecklistWidget } from '../components/onboarding/SetupChecklistWidget';
import { Badge } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useToastStore } from '../store/toast';
import { ImpersonationBanner } from '../components/admin/ImpersonationBanner';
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
    refreshToken,
    activeOrgId,
    activeWorkspaceId,
    overrideOrg,
    setUser,
    setActiveOrg,
    setActiveWorkspace,
    setOverrideOrg,
    clearSession,
  } = useAuthStore();

  const isLeadsSectionActive = [
    '/app/leads',
    '/app/pipeline',
    '/app/contacts',
    '/app/meetings',
    '/app/meeting-reminders',
    '/app/follow-ups',
  ].some((p) => location.pathname.startsWith(p));
  const isIntegrationsSectionActive = [
    '/app/integrations',
    '/app/mailboxes',
    '/app/knowledge',
    '/app/api-keys',
  ].some((p) => location.pathname.startsWith(p));

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsTz, setNewWsTz] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const pushToast = useToastStore((s) => s.push);
  const [helpOpen, setHelpOpen] = useState(false);
  const [leadsOpen, setLeadsOpen] = useState(isLeadsSectionActive);
  const [integrationsOpen, setIntegrationsOpen] = useState(isIntegrationsSectionActive);
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState<string[]>([]);

  useEffect(() => {
    if (isLeadsSectionActive) setLeadsOpen(true);
    if (isIntegrationsSectionActive) setIntegrationsOpen(true);
  }, [isLeadsSectionActive, isIntegrationsSectionActive]);

  const wsMenuRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  useRealtimeEvents();

  useEffect(() => {
    let active = true;
    api
      .get<{ user: AuthUserDTO }>('/auth/me')
      .then((res) => {
        if (active && res?.user) {
          setUser(res.user);
        }
      })
      .catch(() => {
        // ignore transient refresh failure
      });
    return () => {
      active = false;
    };
  }, [setUser]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setWsMenuOpen(false);
        setHelpOpen(false);
        setNotifOpen(false);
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
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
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

  const runtimeQuery = useQuery({
    queryKey: ['auth-runtime', activeOrg?.id],
    queryFn: () =>
      api.get<{
        flags: Record<
          string,
          { enabled: boolean; description: string | null; scope: 'global' | 'organization' }
        >;
        effectiveExperience?: EffectiveAppExperienceDTO;
        organization: {
          id: string;
          name: string;
          slug: string;
          status: string;
          planName: string | null;
          planCode: string | null;
          subscriptionStatus: string | null;
          creditsRemaining: number | null;
        } | null;
      }>('/auth/runtime'),
    refetchInterval: 15_000,
    enabled: Boolean(user),
  });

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

  const notificationsQuery = useQuery({
    queryKey: ['header-notifications', activeOrg?.id],
    queryFn: () =>
      api.get<Array<{ id: string; title: string; body: string; readAt: string | null; createdAt: string }>>(
        '/notifications'
      ),
    enabled: Boolean(user && activeOrg?.id),
    refetchInterval: 30_000,
  });
  const unreadNotifs = (notificationsQuery.data ?? []).filter((n) => !n.readAt);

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
    (!workflowsEnabled && location.pathname.startsWith('/app/automations')) ||
    (!billingEnabled && location.pathname.startsWith('/app/billing')) ||
    (!apiKeysEnabled && location.pathname.startsWith('/app/api-keys'));

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout', { refreshToken });
    } catch {
      // ignore network error on logout
    }
    clearSession();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `group/nav flex items-center ${
      collapsed ? 'justify-center px-0 h-8 w-8 mx-auto' : 'justify-between gap-2.5 px-3 h-8'
    } rounded-full text-[13px] transition-colors duration-150 ${
      isActive
        ? 'bg-zinc-200/70 text-[#141414] font-semibold'
        : 'text-[#141414] font-medium hover:bg-zinc-200/45'
    }`;

  const subLinkClass = ({ isActive }: { isActive: boolean }) =>
    `group/nav flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors duration-150 ${
      isActive
        ? 'bg-zinc-200/70 text-[#141414] font-semibold'
        : 'text-[#4B5563] font-medium hover:bg-zinc-200/45 hover:text-[#141414]'
    }`;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#FAF8F5]">
      {/* Top Workspace Switcher Header */}
      <div
        ref={wsMenuRef}
        className={`relative h-[53px] border-b border-[#E6E6E6] flex items-center shrink-0 ${
          collapsed ? 'justify-center px-1.5 gap-0.5' : 'justify-between px-3 gap-1'
        }`}
      >
        <button
          type="button"
          onClick={() => (collapsed ? setCollapsed(false) : setWsMenuOpen((v) => !v))}
          className={`flex items-center gap-2.5 min-w-0 px-1.5 py-1.5 rounded-lg transition-colors ${
            collapsed ? 'justify-center' : 'flex-1 hover:bg-[#F1F3F6]'
          }`}
          title={activeWorkspace?.name ?? activeOrg?.name ?? 'Neqtra AI'}
        >
          <div className="h-7 w-7 rounded-lg bg-[#111827] flex items-center justify-center text-white font-display font-bold text-xs shrink-0">
            N
          </div>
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
          onClick={() => {
            setWsMenuOpen(false);
            setCollapsed((c) => !c);
          }}
          className="hidden lg:flex h-7 w-7 items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] rounded-md shrink-0 transition-colors"
          aria-label="Toggle sidebar"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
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
                to="/app/meeting-reminders"
                onClick={() => setMobileMenuOpen(false)}
                className={subLinkClass}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <BellRing className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                  Meeting reminders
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
      <div className="border-t border-[#EFEFF2] px-3 py-2.5 space-y-0.5 shrink-0">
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
            <div className="absolute left-full bottom-0 ml-2 w-56 rounded-xl border border-[#E5E7EB] bg-white shadow-[0_12px_32px_rgba(16,24,40,0.12)] py-1.5 z-50">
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
                to="/contact"
                onClick={() => setHelpOpen(false)}
                className="block px-3.5 py-2 text-xs font-medium text-[#111827] hover:bg-[#F8F9FB]"
              >
                Contact Support
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Brand Footer + Sign Out */}
      <div className="border-t border-[#EFEFF2] px-3.5 py-3 flex items-center justify-between gap-2 shrink-0">
        <Link to="/app" className="flex items-center gap-2 min-w-0">
          {effectiveExperience?.brandTokens.lightLogoUrl ? (
            <img
              src={effectiveExperience.brandTokens.lightLogoUrl}
              alt={effectiveExperience.brandTokens.brandName}
              className="h-6 w-auto object-contain"
            />
          ) : (
            <div className="h-6 w-6 rounded-md bg-[#111827] flex items-center justify-center text-white font-display font-bold text-[11px] shrink-0">
              {(effectiveExperience?.brandTokens.brandName ?? 'N').slice(0, 1).toUpperCase()}
            </div>
          )}
          {!collapsed && (
            <span className="font-display font-bold text-sm tracking-tight text-[#111827] truncate">
              {effectiveExperience?.brandTokens.brandName ?? 'Neqtra AI'}
            </span>
          )}
        </Link>
        {!collapsed && (
          <button
            type="button"
            onClick={handleLogout}
            title="Sign out"
            aria-label="Sign out"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <ThemeTokenScope
      tokens={effectiveExperience?.brandTokens}
      className="min-h-screen flex bg-white text-[#141414]"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-[#111827] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col sticky top-0 h-screen bg-[#FAF8F5] border-r border-[#E6E6E6] shrink-0 transition-all duration-200 z-30 ${
          collapsed ? 'w-[64px]' : 'w-64'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#FAF8F5] border-r border-[#E6E6E6] h-full shadow-elevated relative">
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-3.5 right-3 p-1 text-[#666666] z-10"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Utility Bar (53px sticky) */}
        <header className="h-[53px] bg-white/95 backdrop-blur border-b border-[#E6E6E6] px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[#4B5563] hover:bg-[#F5F5F5]"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              {user && user.organizations.length > 1 && (
                <select
                  aria-label="Select organization"
                  value={activeOrgId ?? ''}
                  onChange={(e) => setActiveOrg(e.target.value)}
                  className="text-xs font-semibold text-[#141414] bg-[#F5F5F5] border border-[#E5E5E5] rounded-md px-2 py-1 focus:outline-none focus:border-[#141414] max-w-[160px] truncate"
                >
                  {user.organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              )}

              {activeOrg && (
                <Badge variant="neutral" className="hidden md:inline-flex">
                  {activeOrg.role.replace('_', ' ')}
                </Badge>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {billingEnabled && runtimeOrg && (
              <Link
                to="/app/billing"
                className="hidden sm:inline-flex items-center gap-2 h-8 px-3 rounded-full border border-[#E5E5E5] bg-[#FCFCFC] hover:bg-[#F5F5F5] text-xs font-medium text-[#141414] transition-colors"
                title="View plan & credits"
              >
                <span className="font-semibold">{runtimeOrg.planName ?? 'Trial Plan'}</span>
                <span className="text-[#D4D4D4]">|</span>
                <span className="tabular-nums text-[#17823E] font-semibold">
                  {runtimeOrg.creditsRemaining ?? 0} credits
                </span>
              </Link>
            )}

            {user?.isPlatformAdmin && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#111111] text-white text-xs font-medium hover:bg-[#1F1F1F] transition-colors"
              >
                <Shield className="h-3.5 w-3.5 text-[#26D968]" />
                <span className="hidden sm:inline">Admin</span>
              </Link>
            )}

            <button
              onClick={() => setCmdOpen(true)}
              className="hidden sm:flex items-center gap-2 h-8 px-3 rounded-full bg-[#F5F5F5] border border-[#E5E5E5] text-xs text-[#666666] hover:border-[#D4D4D4] transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search...</span>
              <kbd className="ml-1 font-mono text-[10px] bg-white px-1.5 py-0.5 rounded border border-[#E5E5E5]">
                ⌘K
              </kbd>
            </button>

            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative h-8 w-8 rounded-full border border-[#E5E5E5] bg-white flex items-center justify-center text-[#4B5563] hover:bg-[#F5F5F5]"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifs.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#17823E] ring-2 ring-white" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E5E5E5] rounded-2xl shadow-elevated p-4 z-40 animate-scale-in">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-[#141414]">
                      Notifications ({unreadNotifs.length} unread)
                    </span>
                    <Link
                      to="/app/notifications"
                      onClick={() => setNotifOpen(false)}
                      className="text-[11px] font-medium text-[#17823E] hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  {(notificationsQuery.data ?? []).length === 0 ? (
                    <p className="text-xs text-[#666666] py-4 text-center">
                      No notifications in this workspace yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F5F5F5] max-h-64 overflow-y-auto">
                      {(notificationsQuery.data ?? []).slice(0, 5).map((n) => (
                        <Link
                          key={n.id}
                          to="/app/notifications"
                          onClick={() => setNotifOpen(false)}
                          className="block py-2.5 hover:bg-[#FCFCFC] rounded px-1"
                        >
                          <p className="text-xs font-medium text-[#141414] truncate">{n.title}</p>
                          <p className="text-[11px] text-[#666666] truncate mt-0.5">{n.body}</p>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* User Profile Dropdown */}
            <div ref={userMenuRef} className="relative pl-2 border-l border-[#E5E5E5]">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-full py-1 px-1.5 hover:bg-[#F5F5F5] transition-colors"
                aria-label="User menu"
              >
                <div className="h-7 w-7 rounded-full bg-[#111111] text-white text-xs font-semibold flex items-center justify-center">
                  {user?.fullName?.charAt(0).toUpperCase() ?? 'U'}
                </div>
                <span className="hidden md:inline text-xs font-medium text-[#141414] max-w-[120px] truncate">
                  {user?.fullName}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#666666] hidden md:inline" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-[#E5E5E5] rounded-2xl shadow-elevated py-1.5 z-50 animate-scale-in">
                  <div className="px-3.5 py-2 border-b border-[#F5F5F5]">
                    <p className="text-xs font-semibold text-[#141414] truncate">{user?.fullName}</p>
                    <p className="text-[11px] text-[#666666] truncate">{user?.email}</p>
                  </div>
                  <Link
                    to="/app/settings"
                    onClick={() => setUserMenuOpen(false)}
                    className="block px-3.5 py-2 text-xs text-[#141414] hover:bg-[#F5F5F5]"
                  >
                    Settings
                  </Link>
                  {billingEnabled && (
                    <Link
                      to="/app/billing"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-3.5 py-2 text-xs text-[#141414] hover:bg-[#F5F5F5]"
                    >
                      Billing &amp; Credits
                    </Link>
                  )}
                  {user?.isPlatformAdmin && (
                    <Link
                      to="/admin"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-3.5 py-2 text-xs text-[#17823E] font-medium hover:bg-[#F5F5F5]"
                    >
                      Super Admin Console
                    </Link>
                  )}
                  <div className="my-1 border-t border-[#F5F5F5]" />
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
                to="/admin/tenants"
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
              location.pathname.startsWith('/app/inbox')
                ? 'flex-1 w-full overflow-hidden'
                : 'flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto'
            }
          >
            <Outlet />
          </main>
        )}
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />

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
