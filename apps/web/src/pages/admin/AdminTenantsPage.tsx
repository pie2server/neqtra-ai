import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  ExternalLink,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { OrganizationRole } from '@neqtra/types';
import { TablePager } from '../../components/admin/AdminDataTable';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

interface TenantListItem {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'TRIAL' | 'SUSPENDED' | 'CANCELLED';
  billingEmail: string | null;
  createdAt: string;
  workspaces: Array<{ id: string; name: string; slug: string; timezone: string }>;
  subscription?: {
    id: string;
    status: string;
    creditsRemaining: number;
    currentPeriodEnd: string;
    plan: { id: string; code: string; name: string; monthlyPriceCents: number };
  } | null;
  _count: { members: number; workspaces: number; apiKeys: number; featureFlags: number };
}

interface TenantDetailDTO extends TenantListItem {
  members: Array<{
    id: string;
    role: string;
    user: {
      id: string;
      email: string;
      fullName: string;
      isPlatformAdmin: boolean;
      deletedAt: string | null;
    };
  }>;
  featureFlags: Array<{ id: string; key: string; enabled: boolean; description: string | null }>;
  _count: TenantListItem['_count'] & {
    leads: number;
    conversations: number;
    aiAgents: number;
    workflows: number;
    meetings: number;
  };
  aiUsage: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
}

interface PlanOption {
  id: string;
  code: string;
  name: string;
  monthlyPriceCents: number;
  currency: string;
}

export function AdminTenantsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const setOverrideOrg = useAuthStore((s) => s.setOverrideOrg);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, statusFilter]);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [createForm, setCreateForm] = useState({
    name: '',
    billingEmail: '',
    ownerEmail: '',
    workspaceName: 'Primary Sales Workspace',
    planCode: 'starter',
    status: 'ACTIVE',
  });

  const [subForm, setSubForm] = useState({
    planCode: 'starter',
    status: 'ACTIVE',
    creditsRemaining: '',
    extendDays: '',
  });

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants', search, statusFilter, page],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      qs.set('page', String(page));
      qs.set('limit', '50');
      return api.getPage<TenantListItem>(`/admin/tenants?${qs.toString()}`);
    },
  });

  const plansQuery = useQuery({
    queryKey: ['admin-plans'],
    queryFn: () => api.get<PlanOption[]>('/admin/plans'),
  });

  const detailQuery = useQuery({
    queryKey: ['admin-tenant-detail', selectedTenantId],
    queryFn: () => api.get<TenantDetailDTO>(`/admin/tenants/${selectedTenantId}`),
    enabled: Boolean(selectedTenantId),
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-tenants'] });
    queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
    if (selectedTenantId) {
      queryClient.invalidateQueries({ queryKey: ['admin-tenant-detail', selectedTenantId] });
    }
  };

  const createTenantMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/tenants', {
        name: createForm.name,
        billingEmail: createForm.billingEmail || undefined,
        ownerEmail: createForm.ownerEmail || undefined,
        workspaceName: createForm.workspaceName,
        planCode: createForm.planCode,
        status: createForm.status,
      }),
    onSuccess: () => {
      setShowCreateModal(false);
      setCreateForm({
        name: '',
        billingEmail: '',
        ownerEmail: '',
        workspaceName: 'Primary Sales Workspace',
        planCode: 'starter',
        status: 'ACTIVE',
      });
      invalidateAll();
      pushToast({ title: 'Tenant created', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Failed to create tenant',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const suspendMutation = useMutation({
    mutationFn: (id: string) =>
      api.post(`/admin/tenants/${id}/suspend`, { reason: 'Suspended by Platform Super Admin' }),
    onSuccess: () => {
      invalidateAll();
      pushToast({ title: 'Tenant suspended (user access blocked)', variant: 'warning' });
    },
  });

  const reactivateMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/tenants/${id}/reactivate`),
    onSuccess: () => {
      invalidateAll();
      pushToast({ title: 'Tenant reactivated', variant: 'success' });
    },
  });

  const updateSubMutation = useMutation({
    mutationFn: (tenantId: string) =>
      api.patch(`/admin/tenants/${tenantId}/subscription`, {
        planCode: subForm.planCode || undefined,
        status: subForm.status || undefined,
        ...(subForm.creditsRemaining !== ''
          ? { creditsRemaining: Number(subForm.creditsRemaining) }
          : {}),
        ...(subForm.extendDays !== '' ? { extendDays: Number(subForm.extendDays) } : {}),
      }),
    onSuccess: () => {
      invalidateAll();
      pushToast({ title: 'Subscription & credits updated', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Subscription update failed',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const openInUserApp = (t: TenantListItem) => {
    setOverrideOrg({
      id: t.id,
      name: t.name,
      slug: t.slug,
      role: OrganizationRole.ORG_OWNER,
      status: t.status,
      workspaces: t.workspaces ?? [],
    });
    navigate('/app');
  };

  const openManageModal = (t: TenantListItem) => {
    setSelectedTenantId(t.id);
    setSubForm({
      planCode: t.subscription?.plan?.code ?? 'starter',
      status: t.subscription?.status ?? 'ACTIVE',
      creditsRemaining:
        t.subscription?.creditsRemaining !== undefined
          ? String(t.subscription.creditsRemaining)
          : '',
      extendDays: '',
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">
            Tenants, Subscriptions & Workspace Control
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Create tenants, override plans & AI credits, suspend/reactivate access, or jump directly into any tenant workspace.
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)}>
          <Plus className="h-4 w-4" /> New Tenant
        </Button>
      </div>

      {/* Filters */}
      <Card className="p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tenant name, slug, or billing email..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {['', 'ACTIVE', 'TRIAL', 'SUSPENDED', 'CANCELLED'].map((st) => (
            <button
              key={st || 'ALL'}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                statusFilter === st
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
              }`}
            >
              {st || 'All'}
            </button>
          ))}
        </div>
      </Card>

      {/* Tenants Table */}
      <Card className="overflow-hidden">
        {tenantsQuery.isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : !tenantsQuery.data?.data.length ? (
          <EmptyState
            icon={<Building2 className="h-5 w-5" />}
            title="No tenants match your filters"
            description="Try clearing the search query or create a new tenant organization."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F8F9FB] text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  <th className="py-3 px-4">Tenant</th>
                  <th className="py-3 px-4">Plan & Credits</th>
                  <th className="py-3 px-4">Size</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] text-xs">
                {tenantsQuery.data.data.map((t) => (
                  <tr key={t.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#111827]">{t.name}</p>
                      <p className="text-[11px] text-[#6B7280] font-mono">
                        {t.slug} {t.billingEmail ? `· ${t.billingEmail}` : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-[#111827]">
                        {t.subscription?.plan?.name ?? 'Unassigned'}{' '}
                        {t.subscription && (
                          <span className="text-[11px] text-[#6B7280]">
                            ({t.subscription.status})
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-[#6B7280] tabular-nums">
                        {t.subscription?.creditsRemaining?.toLocaleString() ?? 0} AI credits left
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-[#374151]">
                      {t._count.members} users · {t._count.workspaces} workspaces
                    </td>
                    <td className="py-3.5 px-4">
                      <Badge
                        variant={
                          t.status === 'ACTIVE'
                            ? 'success'
                            : t.status === 'SUSPENDED'
                              ? 'danger'
                              : t.status === 'TRIAL'
                                ? 'brand'
                                : 'neutral'
                        }
                      >
                        {t.status}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openInUserApp(t)}
                          title="Open this tenant in /app"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Open App
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openManageModal(t)}>
                          <Settings2 className="h-3.5 w-3.5" /> Manage
                        </Button>
                        {t.status === 'SUSPENDED' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => reactivateMutation.mutate(t.id)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" /> Reactivate
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => suspendMutation.mutate(t.id)}
                          >
                            <ShieldAlert className="h-3.5 w-3.5 text-[#DC2626]" /> Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tenantsQuery.data && (
          <TablePager
            page={page}
            totalPages={tenantsQuery.data.meta.totalPages}
            total={tenantsQuery.data.meta.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      {/* Create Tenant Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">Create Tenant Organization</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <Input
                label="Organization Name"
                placeholder="Acme Revenue Labs"
                value={createForm.name}
                onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
              />
              <Input
                label="Owner User Email (optional, defaults to you)"
                placeholder="founder@acme.com"
                value={createForm.ownerEmail}
                onChange={(e) => setCreateForm({ ...createForm, ownerEmail: e.target.value })}
              />
              <Input
                label="Billing Email (optional)"
                placeholder="billing@acme.com"
                value={createForm.billingEmail}
                onChange={(e) => setCreateForm({ ...createForm, billingEmail: e.target.value })}
              />
              <Input
                label="Initial Workspace Name"
                value={createForm.workspaceName}
                onChange={(e) => setCreateForm({ ...createForm, workspaceName: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Plan</label>
                  <select
                    value={createForm.planCode}
                    onChange={(e) => setCreateForm({ ...createForm, planCode: e.target.value })}
                    className="w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                  >
                    {(plansQuery.data ?? []).map((p) => (
                      <option key={p.id} value={p.code}>
                        {p.name} ({p.currency} {p.monthlyPriceCents / 100}/mo)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Status</label>
                  <select
                    value={createForm.status}
                    onChange={(e) => setCreateForm({ ...createForm, status: e.target.value })}
                    className="w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="TRIAL">TRIAL</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </Button>
                <Button
                  loading={createTenantMutation.isPending}
                  onClick={() => createTenantMutation.mutate()}
                  disabled={createForm.name.trim().length < 2}
                >
                  Create Tenant
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Manage Tenant Drawer / Modal */}
      {selectedTenantId && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-end">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto shadow-2xl border-l border-[#E5E7EB] p-6 space-y-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-bold text-[#111827]">
                  {detailQuery.data?.name ?? 'Loading tenant...'}
                </h2>
                <p className="text-xs text-[#6B7280] font-mono">{detailQuery.data?.slug}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTenantId(null)}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailQuery.isLoading || !detailQuery.data ? (
              <div className="space-y-3">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            ) : (
              <>
                {/* Metrics */}
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB]">
                    <p className="text-[#6B7280]">Leads / Convs</p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      {detailQuery.data._count.leads} / {detailQuery.data._count.conversations}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB]">
                    <p className="text-[#6B7280]">Agents / Flows</p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      {detailQuery.data._count.aiAgents} / {detailQuery.data._count.workflows}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB]">
                    <p className="text-[#6B7280]">AI Cost</p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      ${detailQuery.data.aiUsage.estimatedCostUsd.toFixed(4)}
                    </p>
                  </div>
                </div>

                {/* Subscription & Credits Override */}
                <Card className="p-4 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Subscription & AI Credits Override
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#374151] mb-1">Plan</label>
                      <select
                        value={subForm.planCode}
                        onChange={(e) => setSubForm({ ...subForm, planCode: e.target.value })}
                        className="w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                      >
                        {(plansQuery.data ?? []).map((p) => (
                          <option key={p.id} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#374151] mb-1">
                        Subscription Status
                      </label>
                      <select
                        value={subForm.status}
                        onChange={(e) => setSubForm({ ...subForm, status: e.target.value })}
                        className="w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                      >
                        {['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'PAUSED', 'CANCELLED'].map(
                          (s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <Input
                      label="AI Credits Remaining"
                      type="number"
                      value={subForm.creditsRemaining}
                      onChange={(e) => setSubForm({ ...subForm, creditsRemaining: e.target.value })}
                    />
                    <Input
                      label="Extend Period (Days)"
                      type="number"
                      placeholder="30"
                      value={subForm.extendDays}
                      onChange={(e) => setSubForm({ ...subForm, extendDays: e.target.value })}
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      loading={updateSubMutation.isPending}
                      onClick={() => updateSubMutation.mutate(detailQuery.data.id)}
                    >
                      Save Subscription Override
                    </Button>
                  </div>
                </Card>

                {/* Members */}
                <Card className="p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Organization Members ({detailQuery.data.members.length})
                  </h3>
                  <div className="divide-y divide-[#E5E7EB]">
                    {detailQuery.data.members.map((m) => (
                      <div key={m.id} className="py-2 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-medium text-[#111827]">{m.user.fullName}</p>
                          <p className="text-[11px] text-[#6B7280]">{m.user.email}</p>
                        </div>
                        <Badge variant="neutral">{m.role}</Badge>
                      </div>
                    ))}
                  </div>
                </Card>

                {/* Workspaces */}
                <Card className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                      Workspaces ({detailQuery.data.workspaces.length})
                    </h3>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openInUserApp(detailQuery.data)}
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Open in /app
                    </Button>
                  </div>
                  <div className="space-y-1.5">
                    {detailQuery.data.workspaces.map((w) => (
                      <div
                        key={w.id}
                        className="p-2.5 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB] flex items-center justify-between text-xs"
                      >
                        <span className="font-medium text-[#111827]">{w.name}</span>
                        <span className="font-mono text-[11px] text-[#6B7280]">{w.slug}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
