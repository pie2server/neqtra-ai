import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Building2,
  Layers,
  Users,
  ShieldAlert,
  CalendarX2,
  CalendarOff,
  Webhook,
  Send,
  Copy,
  Check,
  RefreshCw,
  UserCircle,
  BarChart3,
  Cpu,
  ExternalLink,
} from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { ChangePasswordCard } from '../../components/settings/ChangePasswordCard';

type SettingsTab =
  | 'profile'
  | 'workspaces'
  | 'escalation'
  | 'no-show'
  | 'cancellation'
  | 'usage'
  | 'byok'
  | 'webhooks';

const VALID_SETTINGS_TABS: SettingsTab[] = [
  'profile',
  'workspaces',
  'escalation',
  'no-show',
  'cancellation',
  'usage',
  'byok',
  'webhooks',
];

interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  defaultLanguage: string;
  companyProfile: Record<string, unknown> | null;
  _count: { leads: number; conversations: number; agents: number };
}

interface MemberRow {
  id: string;
  role: string;
  joinedAt: string;
  user: { id: string; email: string; fullName: string; lastLoginAt: string | null };
}

interface WebhookEndpointDTO {
  id: string;
  url: string;
  description: string | null;
  subscribedEvents: string[];
  isActive: boolean;
}

interface AIProviderSummary {
  id: string;
  scope: string;
  name: string;
  type: string;
  hasApiKey: boolean;
  status: string;
  defaultModelKey: string | null;
}

const CONFIGURABLE_ESCALATIONS = [
  {
    key: 'custom_pricing',
    title: 'Custom pricing or enterprise discounts',
    desc: 'Hold replies when prospects ask for custom quotes, volume tiers, or contract redlines.',
  },
  {
    key: 'legal_security',
    title: 'Legal, compliance, or security questionnaires',
    desc: 'Escalate SOC2, GDPR, DPA, or NDA requests to your team before sending.',
  },
  {
    key: 'executive_cc',
    title: 'Executive or multi-stakeholder threads',
    desc: 'Pause auto-send when C-level stakeholders or 3+ recipients join the thread.',
  },
  {
    key: 'competitor_mention',
    title: 'Direct competitor comparisons',
    desc: 'Hold replies when the prospect asks for side-by-side claims against a competitor.',
  },
  {
    key: 'low_confidence',
    title: 'Low AI confidence or missing knowledge',
    desc: 'Require approval whenever RAG confidence drops below your safety threshold.',
  },
];

const ALWAYS_HELD_RULES = [
  'Complaints, hostility, or threats',
  'Unsubscribe, opt-out, or GDPR erasure requests',
  'Spam / phishing / bounce loops',
  'Requests to speak with a specific named human',
  'Contractual commitments or SLA guarantees',
];

export function SettingsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, activeOrgId, activeWorkspaceId, setUser } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const urlTab = searchParams.get('tab') as SettingsTab | null;
  const initialTab: SettingsTab =
    urlTab && VALID_SETTINGS_TABS.includes(urlTab) ? urlTab : 'workspaces';
  const [tab, setTabState] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    const paramTab = searchParams.get('tab') as SettingsTab | null;
    if (paramTab && VALID_SETTINGS_TABS.includes(paramTab) && paramTab !== tab) {
      setTabState(paramTab);
    }
  }, [searchParams, tab]);

  const setTab = (nextTab: SettingsTab) => {
    setTabState(nextTab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', nextTab);
        return next;
      },
      { replace: true }
    );
  };

  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);
  const [orgName, setOrgName] = useState(activeOrg?.name ?? '');
  const [newWsName, setNewWsName] = useState('');
  const [newWsTz, setNewWsTz] = useState('UTC');

  const [escalationChecks, setEscalationChecks] = useState<Record<string, boolean>>({
    custom_pricing: true,
    legal_security: true,
    executive_cc: false,
    competitor_mention: true,
    low_confidence: true,
  });
  const [escalationReminderHours, setEscalationReminderHours] = useState(4);

  const [noShowEnabled, setNoShowEnabled] = useState(true);
  const [noShowDelayMins, setNoShowDelayMins] = useState(15);
  const [noShowTemplate, setNoShowTemplate] = useState(
    'Hi {{firstName}}, looks like we missed each other on the call today. Want to grab another 15-min slot later this week?'
  );
  const [cancelEnabled, setCancelEnabled] = useState(true);
  const [cancelTemplate, setCancelTemplate] = useState(
    'Thanks for the heads up, {{firstName}}! Happy to reschedule whenever timing works better — feel free to pick a new time.'
  );

  const [newWhUrl, setNewWhUrl] = useState('');
  const [newWhDesc, setNewWhDesc] = useState('');
  const [newWhSecret, setNewWhSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const workspacesQuery = useQuery({
    queryKey: ['workspaces', activeOrgId],
    queryFn: () => api.get<WorkspaceRow[]>('/workspaces'),
    enabled: Boolean(activeOrgId),
  });

  const currentWorkspace =
    workspacesQuery.data?.find((w) => w.id === activeWorkspaceId) ?? workspacesQuery.data?.[0];

  useEffect(() => {
    const profile = currentWorkspace?.companyProfile;
    if (!profile) return;
    const esc = profile.escalationRules as Record<string, unknown> | undefined;
    if (esc) {
      if (esc.checks && typeof esc.checks === 'object') {
        setEscalationChecks((prev) => ({ ...prev, ...(esc.checks as Record<string, boolean>) }));
      }
      if (typeof esc.reminderHours === 'number') {
        setEscalationReminderHours(esc.reminderHours);
      }
    }
    const flows = profile.meetingFlows as Record<string, unknown> | undefined;
    if (flows) {
      if (typeof flows.noShowEnabled === 'boolean') setNoShowEnabled(flows.noShowEnabled);
      if (typeof flows.noShowDelayMins === 'number') setNoShowDelayMins(flows.noShowDelayMins);
      if (typeof flows.noShowTemplate === 'string') setNoShowTemplate(flows.noShowTemplate);
      if (typeof flows.cancelEnabled === 'boolean') setCancelEnabled(flows.cancelEnabled);
      if (typeof flows.cancelTemplate === 'string') setCancelTemplate(flows.cancelTemplate);
    }
  }, [currentWorkspace]);

  const membersQuery = useQuery({
    queryKey: ['org-members', activeOrgId],
    queryFn: () => api.get<MemberRow[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId) && tab === 'workspaces',
  });

  const webhooksQuery = useQuery({
    queryKey: ['webhooks', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<WebhookEndpointDTO[]>('/webhooks'),
    enabled: Boolean(activeOrgId) && tab === 'webhooks',
  });

  const aiUsageQuery = useQuery({
    queryKey: ['settings-ai-usage', activeOrgId],
    queryFn: () =>
      api.get<{
        totals: { requests: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number };
      }>('/ai/usage'),
    enabled: Boolean(activeOrgId) && tab === 'usage',
  });

  const aiProvidersQuery = useQuery({
    queryKey: ['settings-ai-providers', activeOrgId],
    queryFn: () => api.get<AIProviderSummary[]>('/ai/providers'),
    enabled: Boolean(activeOrgId) && tab === 'byok',
  });

  const refreshProfile = async () => {
    const res = await api.get<{ user: AuthUserDTO }>('/auth/me');
    setUser(res.user);
  };

  const updateOrgMutation = useMutation({
    mutationFn: () => api.patch(`/organizations/${activeOrgId}`, { name: orgName }),
    onSuccess: async () => {
      await refreshProfile();
      pushToast({ title: 'Organization updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to update organization',
        variant: 'error',
      });
    },
  });

  const createWorkspaceMutation = useMutation({
    mutationFn: () => api.post('/workspaces', { name: newWsName, timezone: newWsTz }),
    onSuccess: async () => {
      setNewWsName('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspaces', activeOrgId] }),
        refreshProfile(),
      ]);
      pushToast({ title: 'Workspace created', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not create workspace',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const saveWorkspaceSettingsMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => {
      if (!currentWorkspace) throw new Error('No active workspace selected');
      const existingProfile = currentWorkspace.companyProfile ?? {};
      return api.patch(`/workspaces/${currentWorkspace.id}`, {
        companyProfile: { ...existingProfile, ...patch },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspaces', activeOrgId] });
      pushToast({ title: 'Workspace settings saved', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to save settings',
        variant: 'error',
      });
    },
  });

  const createWebhookMutation = useMutation({
    mutationFn: () =>
      api.post<{ endpoint: WebhookEndpointDTO; signingSecret: string }>('/webhooks', {
        url: newWhUrl.trim(),
        description: newWhDesc.trim() || undefined,
      }),
    onSuccess: (res) => {
      setNewWhUrl('');
      setNewWhDesc('');
      setNewWhSecret(res.signingSecret);
      setCopiedSecret(false);
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      pushToast({ title: 'Outbound webhook added', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not add webhook',
        description: err instanceof ApiClientError ? err.message : 'Check webhook URL',
        variant: 'error',
      });
    },
  });

  const testWebhookMutation = useMutation({
    mutationFn: (id: string) =>
      api.post<{ success: boolean; statusCode: number | null }>(`/webhooks/${id}/test`, {}),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      pushToast({
        title: res.success ? `Delivered (${res.statusCode})` : 'Test delivery failed',
        variant: res.success ? 'success' : 'warning',
      });
    },
  });

  const rotateSecretMutation = useMutation({
    mutationFn: (id: string) => api.post<{ signingSecret: string }>(`/webhooks/${id}/rotate-secret`, {}),
    onSuccess: (res) => {
      setNewWhSecret(res.signingSecret);
      setCopiedSecret(false);
      pushToast({ title: 'Webhook signing secret rotated', variant: 'success' });
    },
  });

  const totalWorkspaceAgents =
    workspacesQuery.data?.reduce((sum, w) => sum + w._count.agents, 0) ?? 0;

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof Building2 }> = [
    { id: 'profile', label: 'Profile', icon: UserCircle },
    { id: 'workspaces', label: 'Workspaces', icon: Layers },
    { id: 'escalation', label: 'Escalation rules', icon: ShieldAlert },
    { id: 'no-show', label: 'No-show flow', icon: CalendarX2 },
    { id: 'cancellation', label: 'Cancellation flow', icon: CalendarOff },
    { id: 'usage', label: 'Usage', icon: BarChart3 },
    { id: 'byok', label: 'LLM / BYOK', icon: Cpu },
    { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  ];

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-xl font-bold text-[#141414]">Settings</h1>
        <p className="text-xs text-[#666666] mt-0.5">
          Manage your profile, client workspaces, escalation rules, meeting recovery flows, usage,
          BYOK providers, and webhooks.
        </p>
      </div>

      <div className="flex flex-col md:flex-row gap-6 items-start">
        {/* Settings Sub-Sidebar */}
        <aside className="w-full md:w-56 shrink-0 bg-[#FAF8F5] border border-[#E6E6E6] rounded-2xl p-2 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                  active
                    ? 'bg-zinc-200/75 text-[#141414] font-semibold'
                    : 'text-[#4B5563] hover:bg-zinc-200/40 hover:text-[#141414]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Right Content Pane */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {/* PROFILE */}
          {tab === 'profile' && (
            <Card className="p-6 space-y-4">
              <h2 className="text-sm font-semibold text-[#141414]">Account Profile</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                  <span className="text-[#666666] block">Full Name</span>
                  <span className="font-semibold text-[#141414] mt-0.5 block">{user?.fullName}</span>
                </div>
                <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                  <span className="text-[#666666] block">Email Address</span>
                  <span className="font-semibold text-[#141414] mt-0.5 block">{user?.email}</span>
                </div>
                <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                  <span className="text-[#666666] block">Organization Role</span>
                  <span className="font-semibold text-[#141414] mt-0.5 block">
                    {activeOrg?.role.replace('_', ' ') ?? '—'}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                  <span className="text-[#666666] block">Active Workspace</span>
                  <span className="font-semibold text-[#141414] mt-0.5 block">
                    {currentWorkspace ? `${currentWorkspace.name} (${currentWorkspace.timezone})` : 'Master View (All)'}
                  </span>
                </div>
              </div>
            </Card>
          )}
          {tab === 'profile' && <ChangePasswordCard />}

          {/* WORKSPACES & TEAM */}
          {tab === 'workspaces' && (
            <div className="space-y-5">
              <Card className="p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#4B5563]" />
                  <h2 className="text-sm font-semibold text-[#141414]">Organization Profile</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <Input
                    label="Organization Name"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                  />
                  <div>
                    <Button
                      loading={updateOrgMutation.isPending}
                      onClick={() => updateOrgMutation.mutate()}
                      disabled={!orgName.trim() || orgName === activeOrg?.name}
                    >
                      Save Changes
                    </Button>
                  </div>
                </div>
              </Card>

              <Card className="p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-[#4B5563]" />
                    <h2 className="text-sm font-semibold text-[#141414]">Workspaces</h2>
                  </div>
                  <Badge variant="neutral">{workspacesQuery.data?.length ?? 0} total</Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end p-4 rounded-xl bg-[#FCFCFC] border border-[#E5E5E5]">
                  <Input
                    label="New Workspace Name"
                    placeholder="Enterprise Client A"
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                  />
                  <Input
                    label="Timezone"
                    placeholder="UTC"
                    value={newWsTz}
                    onChange={(e) => setNewWsTz(e.target.value)}
                  />
                  <Button
                    loading={createWorkspaceMutation.isPending}
                    onClick={() => createWorkspaceMutation.mutate()}
                    disabled={newWsName.trim().length < 2}
                  >
                    <Plus className="h-3.5 w-3.5" /> Create Workspace
                  </Button>
                </div>

                {workspacesQuery.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : (
                  <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                    {workspacesQuery.data?.map((ws) => (
                      <div key={ws.id} className="p-3.5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-[#141414]">{ws.name}</p>
                          <p className="text-xs text-[#666666] font-mono">
                            {ws.slug} · {ws.timezone}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-[#666666]">
                          <span>{ws._count.leads} leads</span>
                          <span>·</span>
                          <span>{ws._count.agents} agents</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#4B5563]" />
                  <h2 className="text-sm font-semibold text-[#141414]">Team Members</h2>
                </div>
                {membersQuery.isLoading ? (
                  <Skeleton className="h-20 w-full" />
                ) : (
                  <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                    {membersQuery.data?.map((m) => (
                      <div key={m.id} className="p-3.5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-[#141414]">{m.user.fullName}</p>
                          <p className="text-xs text-[#666666]">{m.user.email}</p>
                        </div>
                        <Badge variant="brand">{m.role.replace('_', ' ')}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* ESCALATION RULES */}
          {tab === 'escalation' && (
            <div className="space-y-5">
              <Card className="p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#141414]">
                      Workspace Escalation Guardrails
                    </h2>
                    <p className="text-xs text-[#666666] mt-0.5">
                      {totalWorkspaceAgents > 0
                        ? `Applies across ${totalWorkspaceAgents} inbox agent(s) in your organization — even when set to Auto-send.`
                        : 'These rules will apply automatically as soon as you add an inbox agent.'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    loading={saveWorkspaceSettingsMutation.isPending}
                    onClick={() =>
                      saveWorkspaceSettingsMutation.mutate({
                        escalationRules: {
                          checks: escalationChecks,
                          reminderHours: escalationReminderHours,
                        },
                      })
                    }
                  >
                    Save Rules
                  </Button>
                </div>

                <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                  {CONFIGURABLE_ESCALATIONS.map((item) => (
                    <label
                      key={item.key}
                      className="p-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-[#FCFCFC]"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[#141414]">{item.title}</p>
                        <p className="text-[11px] text-[#666666] mt-0.5">{item.desc}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(escalationChecks[item.key])}
                        onChange={(e) =>
                          setEscalationChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-[#D4D4D4] text-[#141414]"
                      />
                    </label>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-4 pt-2">
                  <div>
                    <p className="text-xs font-medium text-[#141414]">Held reply email reminder delay</p>
                    <p className="text-[11px] text-[#666666]">
                      Notify your team if an escalated thread stays unreviewed.
                    </p>
                  </div>
                  <select
                    value={escalationReminderHours}
                    onChange={(e) => setEscalationReminderHours(Number(e.target.value))}
                    className="h-9 rounded-lg border border-[#E5E5E5] bg-white px-3 text-xs text-[#141414]"
                  >
                    <option value={1}>Every 1 hour</option>
                    <option value={4}>Every 4 hours</option>
                    <option value={12}>Every 12 hours</option>
                    <option value={24}>Every 24 hours</option>
                  </select>
                </div>
              </Card>

              <Card className="p-6 space-y-3 bg-[#FCFCFC]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#666666]">
                  Always Held (Platform Safety Lock)
                </h3>
                <ul className="space-y-1.5 text-xs text-[#374151]">
                  {ALWAYS_HELD_RULES.map((rule) => (
                    <li key={rule} className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
                      {rule}
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}

          {/* NO-SHOW FLOW */}
          {tab === 'no-show' && (
            <Card className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#141414]">Meeting No-Show Flow</h2>
                  <p className="text-xs text-[#666666] mt-0.5">
                    Automatically draft a reschedule follow-up when a lead misses a booked meeting.
                  </p>
                </div>
                <Button
                  size="sm"
                  loading={saveWorkspaceSettingsMutation.isPending}
                  onClick={() =>
                    saveWorkspaceSettingsMutation.mutate({
                      meetingFlows: {
                        noShowEnabled,
                        noShowDelayMins,
                        noShowTemplate,
                        cancelEnabled,
                        cancelTemplate,
                      },
                    })
                  }
                >
                  Save No-Show Flow
                </Button>
              </div>

              <label className="flex items-center justify-between p-4 rounded-xl border border-[#E5E5E5] cursor-pointer">
                <span className="text-xs font-semibold text-[#141414]">
                  Enable automated no-show recovery drafts
                </span>
                <input
                  type="checkbox"
                  checked={noShowEnabled}
                  onChange={(e) => setNoShowEnabled(e.target.checked)}
                />
              </label>

              {noShowEnabled && (
                <div className="space-y-4">
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium text-[#141414] mb-1.5">
                      Wait after scheduled start (minutes)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={noShowDelayMins}
                      onChange={(e) => setNoShowDelayMins(Number(e.target.value))}
                      className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#141414] mb-1.5">
                      Recovery message template
                    </label>
                    <textarea
                      rows={4}
                      value={noShowTemplate}
                      onChange={(e) => setNoShowTemplate(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E5E5] p-3 text-sm text-[#141414]"
                    />
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* CANCELLATION FLOW */}
          {tab === 'cancellation' && (
            <Card className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#141414]">Meeting Cancellation Flow</h2>
                  <p className="text-xs text-[#666666] mt-0.5">
                    Re-engage prospects with fresh availability when a calendar invite is cancelled.
                  </p>
                </div>
                <Button
                  size="sm"
                  loading={saveWorkspaceSettingsMutation.isPending}
                  onClick={() =>
                    saveWorkspaceSettingsMutation.mutate({
                      meetingFlows: {
                        noShowEnabled,
                        noShowDelayMins,
                        noShowTemplate,
                        cancelEnabled,
                        cancelTemplate,
                      },
                    })
                  }
                >
                  Save Cancellation Flow
                </Button>
              </div>

              <label className="flex items-center justify-between p-4 rounded-xl border border-[#E5E5E5] cursor-pointer">
                <span className="text-xs font-semibold text-[#141414]">
                  Enable automated cancellation recovery drafts
                </span>
                <input
                  type="checkbox"
                  checked={cancelEnabled}
                  onChange={(e) => setCancelEnabled(e.target.checked)}
                />
              </label>

              {cancelEnabled && (
                <div>
                  <label className="block text-xs font-medium text-[#141414] mb-1.5">
                    Reschedule message template
                  </label>
                  <textarea
                    rows={4}
                    value={cancelTemplate}
                    onChange={(e) => setCancelTemplate(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E5E5] p-3 text-sm text-[#141414]"
                  />
                </div>
              )}
            </Card>
          )}

          {/* USAGE */}
          {tab === 'usage' && (
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#141414]">AI Usage Summary</h2>
                <Link to="/app/billing" className="text-xs font-semibold text-[#17823E] hover:underline">
                  Manage billing &amp; quotas
                </Link>
              </div>
              {aiUsageQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                    <span className="text-xs text-[#666666]">AI Requests</span>
                    <p className="kpi-serif text-2xl font-medium text-[#141414] mt-1">
                      {aiUsageQuery.data?.totals.requests ?? 0}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                    <span className="text-xs text-[#666666]">Input Tokens</span>
                    <p className="kpi-serif text-2xl font-medium text-[#141414] mt-1">
                      {aiUsageQuery.data?.totals.inputTokens ?? 0}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                    <span className="text-xs text-[#666666]">Output Tokens</span>
                    <p className="kpi-serif text-2xl font-medium text-[#141414] mt-1">
                      {aiUsageQuery.data?.totals.outputTokens ?? 0}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FCFCFC]">
                    <span className="text-xs text-[#666666]">Estimated Cost</span>
                    <p className="kpi-serif text-2xl font-medium text-[#141414] mt-1">
                      ${(aiUsageQuery.data?.totals.estimatedCostUsd ?? 0).toFixed(4)}
                    </p>
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* LLM / BYOK */}
          {tab === 'byok' && (
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#141414]">LLM Providers &amp; BYOK</h2>
                  <p className="text-xs text-[#666666] mt-0.5">
                    Configure AES-256-GCM encrypted OpenAI, Gemini, Anthropic, or Ollama provider keys.
                  </p>
                </div>
                <Link
                  to="/app/agents"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17823E] hover:underline"
                >
                  Open Providers &amp; Models <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
              {aiProvidersQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : !(aiProvidersQuery.data ?? []).length ? (
                <p className="text-xs text-[#666666]">No AI providers configured yet.</p>
              ) : (
                <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                  {(aiProvidersQuery.data ?? []).map((p) => (
                    <div key={p.id} className="p-3.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-[#141414]">{p.name}</p>
                        <p className="text-[11px] text-[#666666]">
                          {p.type} · {p.scope} · {p.defaultModelKey ?? 'default model'}
                        </p>
                      </div>
                      <Badge variant={p.status === 'CONNECTED' ? 'success' : 'neutral'}>
                        {p.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* WEBHOOKS */}
          {tab === 'webhooks' && (
            <Card className="p-6 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#141414]">Outbound Webhooks</h2>
                <p className="text-xs text-[#666666] mt-0.5">
                  Receive HMAC-SHA256 signed JSON events (<code className="font-mono">X-Neqtra-Signature</code>).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end p-4 rounded-xl bg-[#FCFCFC] border border-[#E5E5E5]">
                <Input
                  label="Endpoint URL"
                  placeholder="https://hooks.example.com/neqtra"
                  value={newWhUrl}
                  onChange={(e) => setNewWhUrl(e.target.value)}
                />
                <Input
                  label="Description"
                  placeholder="n8n / CRM Sync"
                  value={newWhDesc}
                  onChange={(e) => setNewWhDesc(e.target.value)}
                />
                <Button
                  loading={createWebhookMutation.isPending}
                  disabled={!newWhUrl.trim().startsWith('http')}
                  onClick={() => createWebhookMutation.mutate()}
                >
                  <Plus className="h-3.5 w-3.5" /> Add Webhook
                </Button>
              </div>

              {newWhSecret && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-emerald-800">
                      Signing Secret (copy now — shown once)
                    </p>
                    <code className="text-xs text-emerald-900 truncate block">{newWhSecret}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigator.clipboard.writeText(newWhSecret);
                      setCopiedSecret(true);
                    }}
                  >
                    {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              )}

              {webhooksQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : !(webhooksQuery.data ?? []).length ? (
                <p className="text-xs text-[#666666] py-6 text-center">
                  No outbound webhook endpoints configured in this workspace yet.
                </p>
              ) : (
                <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                  {webhooksQuery.data?.map((wh) => (
                    <div key={wh.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#141414] truncate">{wh.url}</p>
                        <p className="text-[11px] text-[#666666] mt-0.5">
                          {wh.description || 'Workspace webhook'} · {wh.subscribedEvents.length} events
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => testWebhookMutation.mutate(wh.id)}>
                          <Send className="h-3 w-3" /> Test
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => rotateSecretMutation.mutate(wh.id)}>
                          <RefreshCw className="h-3 w-3" /> Rotate secret
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
