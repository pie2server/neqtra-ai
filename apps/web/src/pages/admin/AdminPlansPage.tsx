import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Pencil, Plus, X } from 'lucide-react';
import { PLAN_ENTITLEMENT_CATALOG } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';

interface AdminPlanDTO {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  currency: string;
  maxUsers: number;
  maxWorkspaces: number;
  maxAgents: number;
  maxActiveWorkflows: number;
  monthlyExecutions: number;
  monthlyAiCredits: number;
  isActive: boolean;
  features: Record<string, unknown>;
  _count?: { subscriptions: number };
}

export function AdminPlansPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [editingPlan, setEditingPlan] = useState<AdminPlanDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    description: '',
    monthlyPriceUsd: '49',
    yearlyPriceUsd: '470',
    currency: 'USD',
    maxUsers: '10',
    maxWorkspaces: '3',
    maxAgents: '5',
    maxActiveWorkflows: '20',
    monthlyExecutions: '5000',
    monthlyAiCredits: '5000',
    isActive: true,
    features: {} as Record<string, unknown>,
  });

  const plansQuery = useQuery({
    queryKey: ['admin-plans'],
    queryFn: () => api.get<AdminPlanDTO[]>('/admin/plans'),
  });

  const openCreate = () => {
    setEditingPlan(null);
    setCreating(true);
    setForm({
      code: '',
      name: '',
      description: '',
      monthlyPriceUsd: '99',
      yearlyPriceUsd: '990',
      currency: 'USD',
      maxUsers: '10',
      maxWorkspaces: '5',
      maxAgents: '10',
      maxActiveWorkflows: '25',
      monthlyExecutions: '10000',
      monthlyAiCredits: '10000',
      isActive: true,
      features: { unifiedInbox: true, workflowBuilder: true, apiAccess: true },
    });
  };

  const openEdit = (p: AdminPlanDTO) => {
    setCreating(false);
    setEditingPlan(p);
    setForm({
      code: p.code,
      name: p.name,
      description: p.description ?? '',
      monthlyPriceUsd: String(p.monthlyPriceCents / 100),
      yearlyPriceUsd: String(p.yearlyPriceCents / 100),
      currency: p.currency,
      maxUsers: String(p.maxUsers),
      maxWorkspaces: String(p.maxWorkspaces),
      maxAgents: String(p.maxAgents),
      maxActiveWorkflows: String(p.maxActiveWorkflows),
      monthlyExecutions: String(p.monthlyExecutions),
      monthlyAiCredits: String(p.monthlyAiCredits),
      isActive: p.isActive,
      features: { ...(p.features ?? {}) },
    });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name,
        description: form.description || undefined,
        monthlyPriceCents: Math.round(Number(form.monthlyPriceUsd) * 100),
        yearlyPriceCents: Math.round(Number(form.yearlyPriceUsd) * 100),
        maxUsers: Number(form.maxUsers),
        maxWorkspaces: Number(form.maxWorkspaces),
        maxAgents: Number(form.maxAgents),
        maxActiveWorkflows: Number(form.maxActiveWorkflows),
        monthlyExecutions: Number(form.monthlyExecutions),
        monthlyAiCredits: Number(form.monthlyAiCredits),
        isActive: form.isActive,
        features: form.features,
      };
      if (editingPlan) {
        return api.patch(`/admin/plans/${editingPlan.id}`, payload);
      }
      return api.post('/admin/plans', { code: form.code, currency: form.currency, ...payload });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-plans'] });
      setCreating(false);
      setEditingPlan(null);
      pushToast({ title: editingPlan ? 'Plan updated' : 'Plan created', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Plan save failed',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Plans & Quota Limits</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Configure SaaS subscription tiers, pricing, and workspace quotas reflected in `/app/billing`.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" /> Create Plan
        </Button>
      </div>

      {plansQuery.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-60 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {(plansQuery.data ?? []).map((p) => (
            <Card key={p.id} className="p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-[#4B5563]" />
                      <h2 className="text-sm font-semibold text-[#111827]">{p.name}</h2>
                    </div>
                    <p className="text-[11px] font-mono text-[#6B7280] mt-0.5">{p.code}</p>
                  </div>
                  <Badge variant={p.isActive ? 'success' : 'neutral'}>
                    {p.isActive ? 'Active' : 'Hidden'}
                  </Badge>
                </div>

                <div>
                  <p className="text-2xl font-display font-bold text-[#111827] tabular-nums">
                    {p.currency} {(p.monthlyPriceCents / 100).toLocaleString()}
                    <span className="text-xs font-normal text-[#6B7280]"> / mo</span>
                  </p>
                  <p className="text-[11px] text-[#6B7280]">
                    {p.currency} {(p.yearlyPriceCents / 100).toLocaleString()} / yr ·{' '}
                    {p._count?.subscriptions ?? 0} tenant subscriptions
                  </p>
                </div>

                {p.description && <p className="text-xs text-[#4B5563]">{p.description}</p>}

                <div className="pt-2 border-t border-[#E5E7EB] space-y-1 text-[11px] text-[#374151]">
                  <p>Workspaces: {p.maxWorkspaces} · Users: {p.maxUsers}</p>
                  <p>AI Agents: {p.maxAgents} · Workflows: {p.maxActiveWorkflows}</p>
                  <p>Monthly AI Credits: {p.monthlyAiCredits.toLocaleString()}</p>
                  <p>Monthly Executions: {p.monthlyExecutions.toLocaleString()}</p>
                </div>

                {Object.entries(p.features ?? {}).some(([, v]) => Boolean(v)) && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {PLAN_ENTITLEMENT_CATALOG.filter((e) => Boolean(p.features?.[e.key])).map((ent) => (
                      <Badge key={ent.key} variant="neutral">
                        {ent.key}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <Button size="sm" variant="secondary" onClick={() => openEdit(p)} className="w-full">
                <Pencil className="h-3.5 w-3.5" /> Edit Plan & Quotas
              </Button>
            </Card>
          ))}
        </div>
      )}

      {(creating || editingPlan) && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">
                {editingPlan ? `Edit Plan: ${editingPlan.name}` : 'Create Subscription Plan'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setEditingPlan(null);
                }}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {!editingPlan && (
                <Input
                  label="Plan Code"
                  placeholder="pro"
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                />
              )}
              <Input
                label="Display Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              {!editingPlan && (
                <label className="text-xs font-medium text-[#111827]">
                  Currency
                  <select
                    value={form.currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value })}
                    className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E7EB] text-xs bg-white"
                  >
                    <option value="USD">USD (Stripe)</option>
                    <option value="INR">INR (Stripe or Razorpay)</option>
                  </select>
                </label>
              )}
              <Input
                label={`Monthly Price (${form.currency})`}
                type="number"
                value={form.monthlyPriceUsd}
                onChange={(e) => setForm({ ...form, monthlyPriceUsd: e.target.value })}
              />
              <Input
                label={`Yearly Price (${form.currency})`}
                type="number"
                value={form.yearlyPriceUsd}
                onChange={(e) => setForm({ ...form, yearlyPriceUsd: e.target.value })}
              />
              <Input
                label="Max Users"
                type="number"
                value={form.maxUsers}
                onChange={(e) => setForm({ ...form, maxUsers: e.target.value })}
              />
              <Input
                label="Max Workspaces"
                type="number"
                value={form.maxWorkspaces}
                onChange={(e) => setForm({ ...form, maxWorkspaces: e.target.value })}
              />
              <Input
                label="Max AI Agents"
                type="number"
                value={form.maxAgents}
                onChange={(e) => setForm({ ...form, maxAgents: e.target.value })}
              />
              <Input
                label="Max Workflows"
                type="number"
                value={form.maxActiveWorkflows}
                onChange={(e) => setForm({ ...form, maxActiveWorkflows: e.target.value })}
              />
              <Input
                label="Monthly AI Credits"
                type="number"
                value={form.monthlyAiCredits}
                onChange={(e) => setForm({ ...form, monthlyAiCredits: e.target.value })}
              />
              <Input
                label="Monthly Executions"
                type="number"
                value={form.monthlyExecutions}
                onChange={(e) => setForm({ ...form, monthlyExecutions: e.target.value })}
              />
            </div>

            <Input
              label="Description"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />

            <label className="flex items-center gap-2 text-xs text-[#374151]">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Plan visible in User Billing (`/app/billing`)
            </label>

            <div className="space-y-2 pt-2 border-t border-[#E5E7EB]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Plan Feature Entitlements
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PLAN_ENTITLEMENT_CATALOG.map((ent) => {
                  const checked = Boolean(form.features?.[ent.key]);
                  return (
                    <label
                      key={ent.key}
                      className="flex items-start gap-2 p-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={checked}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            features: { ...form.features, [ent.key]: e.target.checked },
                          })
                        }
                      />
                      <span>
                        <span className="font-medium text-[#111827] block">{ent.label}</span>
                        <span className="text-[10px] text-[#6B7280] block">{ent.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setCreating(false);
                  setEditingPlan(null);
                }}
              >
                Cancel
              </Button>
              <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                {editingPlan ? 'Save Changes' : 'Create Plan'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
