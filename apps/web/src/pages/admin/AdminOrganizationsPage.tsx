import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Building2, Plus, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { useAuthStore } from '../../store/auth';
import { hasAdminPermission } from '@neqtra/types';
import { useAdminContextStore } from '../../store/adminContext';
import { Badge, Card, EmptyState, Tabs } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import {
  AuditTimeline,
  ConfirmationDialog,
  ErrorState,
  FilterBar,
  LoadingSkeleton,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';
import { AdminDataTable, type AdminColumn } from '../../components/admin/AdminDataTable';

interface OrgListRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  billingEmail: string | null;
  createdAt: string;
  subscription?: {
    id: string;
    status: string;
    creditsRemaining: number;
    plan: { id: string; code: string; name: string; monthlyPriceCents: number };
  } | null;
  members?: Array<{ user: { id: string; email: string; fullName: string } }>;
  _count: { members: number; workspaces: number };
}

interface OrgDetailDTO extends OrgListRow {
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    timezone: string;
    _count: { leads: number; contacts: number; agents: number; workflows: number; integrations: number };
  }>;
  members: Array<{
    id: string;
    role: string;
    user: {
      id: string;
      email: string;
      fullName: string;
      isPlatformAdmin: boolean;
      lastLoginAt: string | null;
      deletedAt: string | null;
    };
  }>;
  _count: OrgListRow['_count'] & {
    leads: number;
    conversations: number;
    aiAgents: number;
    workflows: number;
    meetings: number;
    integrations: number;
    apiKeys: number;
  };
  aiUsage: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    creditAdjustments: Array<{
      id: string;
      deltaCredits: number;
      balanceBefore: number;
      balanceAfter: number;
      reason: string;
      createdAt: string;
      adminUser?: { email: string };
    }>;
  };
  billing: {
    invoices: Array<{ id: string; provider: string; amountCents: number; currency: string; status: string; createdAt: string }>;
    payments: Array<{ id: string; provider: string; amountCents: number; currency: string; status: string; createdAt: string }>;
  };
  integrations: Array<{
    id: string;
    provider: string;
    displayName: string;
    accountEmail: string | null;
    status: string;
    lastSyncedAt: string | null;
    lastError: string | null;
    oauthExpiresAt: string | null;
  }>;
  activity: Array<{
    id: string;
    action: string;
    resource: string;
    createdAt: string;
    user?: { email: string; fullName: string } | null;
    details?: unknown;
  }>;
  security: {
    apiKeys: Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; revokedAt: string | null; lastUsedAt: string | null }>;
    securityEvents: Array<{
      id: string;
      action: string;
      resource: string;
      createdAt: string;
      user?: { email: string; fullName: string } | null;
      details?: unknown;
    }>;
  };
  adminNotes: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { email: string; fullName: string };
  }>;
}

type DetailTab =
  | 'overview'
  | 'members'
  | 'workspaces'
  | 'subscription'
  | 'billing'
  | 'ai_usage'
  | 'integrations'
  | 'activity'
  | 'security';

export function AdminOrganizationsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const { setSelectedTenantOrg } = useAdminContextStore();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [planCode, setPlanCode] = useState('ALL');
  const [sortBy, setSortBy] = useState<'createdAt' | 'name' | 'status'>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [noteInput, setNoteInput] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState<OrgDetailDTO | null>(null);

  const [newOrg, setNewOrg] = useState({
    name: '',
    ownerEmail: '',
    ownerFullName: '',
    ownerPassword: '',
    planCode: 'starter',
  });
  const [subForm, setSubForm] = useState({ planCode: '', status: '' });
  const user = useAuthStore((s) => s.user);
  // Plan overrides need billing:manage on the server; without it the tab is read-only.
  const canManageBilling = hasAdminPermission(
    Boolean(user?.isPlatformAdmin),
    user?.adminPermissions,
    'admin:billing:manage'
  );

  const plansQuery = useQuery({
    queryKey: ['admin-plans'],
    queryFn: () => api.get<Array<{ id: string; code: string; name: string }>>('/admin/plans'),
    enabled: canManageBilling,
  });

  const listQuery = useQuery({
    queryKey: ['admin-orgs', search, status, planCode, sortBy, sortDir, page],
    queryFn: () =>
      api.getPage<OrgListRow>(
        `/admin/organizations?search=${encodeURIComponent(search)}&status=${status}&planCode=${planCode}&sortBy=${sortBy}&sortDir=${sortDir}&page=${page}&limit=20`
      ),
  });

  const detailQuery = useQuery({
    queryKey: ['admin-org-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => api.get<OrgDetailDTO>(`/admin/organizations/${selectedId}`),
  });

  const createMutation = useMutation({
    mutationFn: () => api.post('/admin/tenants', newOrg),
    onSuccess: () => {
      pushToast({ title: 'Organization provisioned', variant: 'success' });
      setCreateOpen(false);
      setNewOrg({ name: '', ownerEmail: '', ownerFullName: '', ownerPassword: '', planCode: 'starter' });
      void qc.invalidateQueries({ queryKey: ['admin-orgs'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Creation failed', variant: 'error' }),
  });

  const suspendMutation = useMutation({
    mutationFn: ({ id, suspend }: { id: string; suspend: boolean }) =>
      api.post(
        `/admin/tenants/${id}/${suspend ? 'suspend' : 'reactivate'}`,
        suspend ? { reason: 'Suspended from Super Admin Control Center' } : {}
      ),
    onSuccess: (_, vars) => {
      pushToast({
        title: vars.suspend ? 'Organization suspended cleanly (data preserved)' : 'Organization reactivated',
        variant: 'success',
      });
      setConfirmSuspend(null);
      void qc.invalidateQueries({ queryKey: ['admin-orgs'] });
      void qc.invalidateQueries({ queryKey: ['admin-org-detail', vars.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Action failed', variant: 'error' }),
  });

  const subMutation = useMutation({
    mutationFn: (id: string) =>
      api.patch(`/admin/tenants/${id}/subscription`, {
        ...(subForm.planCode ? { planCode: subForm.planCode } : {}),
        ...(subForm.status ? { status: subForm.status } : {}),
        // No credit balance here: a value loaded earlier would overwrite usage since then (G8 H2).
        // Balance changes go through the audited credit adjustment in Tenant Control.
      }),
    onSuccess: (_, id) => {
      pushToast({ title: 'Subscription & limits updated', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-orgs'] });
      void qc.invalidateQueries({ queryKey: ['admin-org-detail', id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Update failed', variant: 'error' }),
  });

  const noteMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      api.post(`/admin/organizations/${id}/notes`, { content }),
    onSuccess: (_, vars) => {
      pushToast({ title: 'Internal admin note recorded', variant: 'success' });
      setNoteInput('');
      void qc.invalidateQueries({ queryKey: ['admin-org-detail', vars.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed to save note', variant: 'error' }),
  });

  const columns: AdminColumn<OrgListRow>[] = [
    {
      key: 'name',
      header: 'Organization',
      sortable: true,
      render: (r) => (
        <div>
          <p className="font-semibold text-[#141414]">{r.name}</p>
          <p className="text-[11px] font-mono text-[#6B7280]">{r.slug}</p>
        </div>
      ),
    },
    {
      key: 'owner',
      header: 'Owner',
      render: (r) => (
        <span className="text-xs text-[#4B5563]">
          {r.members?.[0]?.user.email ?? r.billingEmail ?? '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (r) => <StatusIndicator status={r.status} />,
    },
    {
      key: 'plan',
      header: 'Subscription',
      render: (r) => (
        <div>
          <span className="font-medium text-[#141414]">{r.subscription?.plan?.name ?? 'None'}</span>
          {r.subscription && (
            <p className="text-[11px] text-[#6B7280] tabular-nums">
              {r.subscription.creditsRemaining.toLocaleString()} credits · {r.subscription.status}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'counts',
      header: 'Scale',
      render: (r) => (
        <span className="text-xs text-[#6B7280] tabular-nums">
          {r._count.members} users · {r._count.workspaces} ws
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created / Action',
      sortable: true,
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-2">
          <span className="text-xs text-[#6B7280] tabular-nums">
            {new Date(r.createdAt).toLocaleDateString()}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedTenantOrg({ id: r.id, name: r.name });
              navigate(`/admin/tenant/${r.id}/overview`);
            }}
          >
            Tenant Control <ArrowRight className="h-3 w-3" />
          </Button>
        </div>
      ),
    },
  ];

  const d = detailQuery.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#141414]">Organizations &amp; Tenants</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Search, suspend, manage subscriptions, inspect workspaces, billing, AI credits, and security.
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> New Organization
        </Button>
      </div>

      <FilterBar
        search={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search organization name, slug, or billing email..."
      >
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 rounded-lg border border-[#E5E5E5] bg-white text-xs text-[#141414]"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="TRIAL">Trial</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="CANCELLED">Cancelled</option>
        </select>

        <select
          value={planCode}
          onChange={(e) => {
            setPlanCode(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 rounded-lg border border-[#E5E5E5] bg-white text-xs text-[#141414]"
        >
          <option value="ALL">All Plans</option>
          {(plansQuery.data ?? []).map((p) => (
            <option key={p.id} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </FilterBar>

      <AdminDataTable
        columns={columns}
        rows={listQuery.data?.data ?? []}
        page={page}
        totalPages={listQuery.data?.meta.totalPages}
        total={listQuery.data?.meta.total}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        loading={listQuery.isLoading}
        error={
          listQuery.isError
            ? listQuery.error instanceof ApiClientError
              ? listQuery.error.message
              : 'Failed to load organizations'
            : null
        }
        onRetry={() => listQuery.refetch()}
        emptyIcon={<Building2 className="h-5 w-5" />}
        emptyTitle="No organizations match filter"
        emptyDescription="Broaden your search or provision a new customer organization."
        sortBy={sortBy}
        onSortChange={(key) => {
          if (key === 'name' || key === 'status' || key === 'createdAt') {
            if (sortBy === key) setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
            else {
              setSortBy(key);
              setSortDir('asc');
            }
          }
        }}
        onRowClick={(r) => {
          setSelectedId(r.id);
          setDetailTab('overview');
          setSubForm({
            planCode: r.subscription?.plan.code ?? '',
            status: r.subscription?.status ?? '',
          });
        }}
      />

      <Drawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={d?.name ?? 'Organization Detail'}
        subtitle={d ? `${d.slug} · ${d.status}` : 'Loading tenant telemetry...'}
        widthClass="w-full max-w-[720px]"
      >
        {detailQuery.isLoading ? (
          <LoadingSkeleton rows={5} />
        ) : detailQuery.isError || !d ? (
          <ErrorState onRetry={() => detailQuery.refetch()} />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E5E5]">
              <div className="flex items-center gap-2">
                <StatusIndicator status={d.status} />
                {d.subscription && (
                  <Badge variant="brand">
                    {d.subscription.plan.name} · {d.subscription.creditsRemaining.toLocaleString()} credits
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSelectedTenantOrg({ id: d.id, name: d.name });
                    setSelectedId(null);
                    navigate(`/admin/tenant/${d.id}/overview`);
                  }}
                >
                  Open Tenant Control <ArrowRight className="h-3.5 w-3.5" />
                </Button>
                {d.status === 'SUSPENDED' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={suspendMutation.isPending}
                    onClick={() => suspendMutation.mutate({ id: d.id, suspend: false })}
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#17823E]" /> Reactivate
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmSuspend(d)}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Suspend
                  </Button>
                )}
              </div>
            </div>

            <Tabs
              value={detailTab}
              onChange={setDetailTab}
              items={[
                { id: 'overview', label: 'Overview' },
                { id: 'members', label: 'Members', count: d.members.length },
                { id: 'workspaces', label: 'Workspaces', count: d.workspaces.length },
                { id: 'subscription', label: 'Subscription' },
                { id: 'billing', label: 'Billing', count: d.billing.payments.length },
                { id: 'ai_usage', label: 'AI Usage' },
                { id: 'integrations', label: 'Integrations', count: d.integrations.length },
                { id: 'activity', label: 'Activity' },
                { id: 'security', label: 'Security' },
              ]}
            />

            {detailTab === 'overview' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Leads / Threads</p>
                    <p className="text-base font-bold mt-1">
                      {d._count.leads} / {d._count.conversations}
                    </p>
                  </Card>
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Agents / Workflows</p>
                    <p className="text-base font-bold mt-1">
                      {d._count.aiAgents} / {d._count.workflows}
                    </p>
                  </Card>
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Meetings / Integrations</p>
                    <p className="text-base font-bold mt-1">
                      {d._count.meetings} / {d._count.integrations}
                    </p>
                  </Card>
                </div>

                <Card className="p-4 space-y-3">
                  <h4 className="text-xs font-semibold text-[#141414]">Internal Admin Notes</h4>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Add internal account note (audited)..."
                      className="flex-1 h-9 px-3 rounded-lg border border-[#E5E5E5] text-xs"
                    />
                    <Button
                      size="sm"
                      disabled={noteInput.trim().length < 2}
                      loading={noteMutation.isPending}
                      onClick={() => noteMutation.mutate({ id: d.id, content: noteInput.trim() })}
                    >
                      Save Note
                    </Button>
                  </div>
                  <div className="divide-y divide-[#F0F0F0]">
                    {d.adminNotes.length === 0 ? (
                      <p className="text-xs text-[#6B7280] py-2">No internal notes yet.</p>
                    ) : (
                      d.adminNotes.map((n) => (
                        <div key={n.id} className="py-2 text-xs">
                          <p className="text-[#141414]">{n.content}</p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">
                            {n.author.email} · {new Date(n.createdAt).toLocaleString()}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </Card>
              </div>
            )}

            {detailTab === 'members' && (
              <div className="divide-y divide-[#F0F0F0] border border-[#E5E5E5] rounded-xl bg-white">
                {d.members.map((m) => (
                  <div key={m.id} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold text-[#141414]">{m.user.fullName}</p>
                      <p className="text-[11px] text-[#6B7280]">{m.user.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="brand">{m.role}</Badge>
                      {m.user.deletedAt && <Badge variant="danger">Suspended</Badge>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'workspaces' && (
              <div className="divide-y divide-[#F0F0F0] border border-[#E5E5E5] rounded-xl bg-white">
                {d.workspaces.map((w) => (
                  <div key={w.id} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold text-[#141414]">{w.name}</p>
                      <p className="text-[11px] font-mono text-[#6B7280]">
                        {w.slug} · TZ: {w.timezone}
                      </p>
                    </div>
                    <span className="text-[11px] text-[#6B7280] tabular-nums">
                      {w._count.leads} leads · {w._count.agents} agents · {w._count.integrations} integrations
                    </span>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'subscription' && (
              <Card className="p-4 space-y-3">
                <h4 className="text-xs font-semibold text-[#141414]">Override Subscription Plan</h4>
                {!canManageBilling ? (
                  <p role="note" className="text-xs text-[#6B7280]">
                    {d.subscription ? `${d.subscription.plan.name} · ${d.subscription.status} · ` : 'No subscription · '}
                    {(d.subscription?.creditsRemaining ?? 0).toLocaleString()} credits. Changing the plan or status
                    needs the Billing manage permission.
                  </p>
                ) : (<>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-[#6B7280]">Plan</label>
                    <select
                      value={subForm.planCode}
                      onChange={(e) => setSubForm((s) => ({ ...s, planCode: e.target.value }))}
                      className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E5E5] text-xs bg-white"
                    >
                      {(plansQuery.data ?? []).map((p) => (
                        <option key={p.id} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#6B7280]">Status</label>
                    <select
                      value={subForm.status}
                      onChange={(e) => setSubForm((s) => ({ ...s, status: e.target.value }))}
                      className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E5E5] text-xs bg-white"
                    >
                      {['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELLED', 'PAUSED'].map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#6B7280]">Credits Remaining</span>
                    <p className="h-9 mt-1 flex items-center text-xs font-mono tabular-nums">
                      {(d.subscription?.creditsRemaining ?? 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-[#6B7280]">Change it with the credit adjustment in Tenant Control.</p>
                  </div>
                </div>
                <Button size="sm" loading={subMutation.isPending} onClick={() => subMutation.mutate(d.id)}>
                  Save Subscription Override
                </Button>
                </>)}
              </Card>
            )}

            {detailTab === 'billing' && (
              <div className="space-y-3">
                <Card className="p-4">
                  <h4 className="text-xs font-semibold text-[#141414] mb-2">Payments &amp; Invoices</h4>
                  {d.billing.payments.length === 0 && d.billing.invoices.length === 0 ? (
                    <EmptyState
                      icon={<Building2 className="h-4 w-4" />}
                      title="No payment transactions yet"
                      description="Stripe and Razorpay payment records appear after live webhook events."
                    />
                  ) : (
                    <div className="divide-y divide-[#F0F0F0] text-xs">
                      {d.billing.payments.map((p) => (
                        <div key={p.id} className="py-2 flex items-center justify-between">
                          <span>
                            {p.provider} · ${(p.amountCents / 100).toFixed(2)} {p.currency}
                          </span>
                          <StatusIndicator status={p.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {detailTab === 'ai_usage' && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Requests</p>
                    <p className="text-base font-bold mt-1">{d.aiUsage.requests}</p>
                  </Card>
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Total Tokens</p>
                    <p className="text-base font-bold mt-1">
                      {(d.aiUsage.inputTokens + d.aiUsage.outputTokens).toLocaleString()}
                    </p>
                  </Card>
                  <Card className="p-3">
                    <p className="text-[#6B7280]">Est. Token Cost</p>
                    <p className="text-base font-bold mt-1">${d.aiUsage.estimatedCostUsd.toFixed(4)}</p>
                  </Card>
                </div>
                <Card className="p-4">
                  <h4 className="text-xs font-semibold text-[#141414] mb-2">Admin Credit Adjustments</h4>
                  {d.aiUsage.creditAdjustments.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">No manual credit adjustments recorded.</p>
                  ) : (
                    <div className="divide-y divide-[#F0F0F0] text-xs">
                      {d.aiUsage.creditAdjustments.map((adj) => (
                        <div key={adj.id} className="py-2 flex items-center justify-between">
                          <div>
                            <span className="font-mono font-semibold">
                              {adj.deltaCredits > 0 ? `+${adj.deltaCredits}` : adj.deltaCredits}
                            </span>{' '}
                            credits ({adj.balanceBefore} → {adj.balanceAfter}) · {adj.reason}
                          </div>
                          <span className="text-[#6B7280]">{new Date(adj.createdAt).toLocaleDateString()}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {detailTab === 'integrations' && (
              <div className="divide-y divide-[#F0F0F0] border border-[#E5E5E5] rounded-xl bg-white">
                {d.integrations.length === 0 ? (
                  <p className="p-4 text-xs text-[#6B7280]">No integrations configured.</p>
                ) : (
                  d.integrations.map((i) => (
                    <div key={i.id} className="p-3 flex items-center justify-between text-xs gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#141414]">
                          {i.displayName} ({i.provider})
                        </p>
                        <p className="text-[11px] text-[#6B7280] truncate">
                          {i.accountEmail ?? 'No email'} {i.lastError ? `· Error: ${i.lastError}` : ''}
                        </p>
                      </div>
                      <StatusIndicator status={i.status} />
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'activity' && (
              <Card className="p-4">
                <AuditTimeline events={d.activity} />
              </Card>
            )}

            {detailTab === 'security' && (
              <div className="space-y-3">
                <Card className="p-4">
                  <h4 className="text-xs font-semibold text-[#141414] mb-2">API Keys (Prefixes Only)</h4>
                  {d.security.apiKeys.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">No API keys provisioned.</p>
                  ) : (
                    <div className="divide-y divide-[#F0F0F0] text-xs">
                      {d.security.apiKeys.map((k) => (
                        <div key={k.id} className="py-2 flex items-center justify-between">
                          <div>
                            <span className="font-semibold">{k.name}</span> ·{' '}
                            <span className="font-mono text-[#6B7280]">{k.keyPrefix}...</span>
                          </div>
                          <StatusIndicator status={k.revokedAt ? 'REVOKED' : 'ACTIVE'} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                <Card className="p-4">
                  <h4 className="text-xs font-semibold text-[#141414] mb-2">Security Events</h4>
                  <AuditTimeline events={d.security.securityEvents} />
                </Card>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Provision New Organization"
        description="Creates organization, primary workspace, default pipeline, owner user, and subscription."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Create Organization
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Organization Name"
            value={newOrg.name}
            onChange={(e) => setNewOrg((s) => ({ ...s, name: e.target.value }))}
            placeholder="Acme Revenue Corp"
          />
          <Input
            label="Owner Email"
            value={newOrg.ownerEmail}
            onChange={(e) => setNewOrg((s) => ({ ...s, ownerEmail: e.target.value }))}
            placeholder="founder@acme.io"
          />
          <Input
            label="Owner Full Name"
            value={newOrg.ownerFullName}
            onChange={(e) => setNewOrg((s) => ({ ...s, ownerFullName: e.target.value }))}
            placeholder="Alex Morgan"
          />
          <Input
            label="Initial Owner Password (if new user)"
            type="password"
            value={newOrg.ownerPassword}
            onChange={(e) => setNewOrg((s) => ({ ...s, ownerPassword: e.target.value }))}
          />
        </div>
      </Modal>

      <ConfirmationDialog
        open={Boolean(confirmSuspend)}
        onClose={() => setConfirmSuspend(null)}
        title={`Suspend ${confirmSuspend?.name ?? 'Organization'}?`}
        description="Members will be blocked from workspace API mutations while all customer data, workflows, and credentials stay preserved."
        confirmLabel="Suspend Organization"
        requireTypedConfirm={confirmSuspend?.slug}
        loading={suspendMutation.isPending}
        onConfirm={() => {
          if (confirmSuspend) suspendMutation.mutate({ id: confirmSuspend.id, suspend: true });
        }}
      />
    </div>
  );
}
