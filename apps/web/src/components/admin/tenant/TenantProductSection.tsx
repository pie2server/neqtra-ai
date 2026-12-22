import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasAdminPermission, PLAN_ENTITLEMENT_CATALOG } from '@neqtra/types';
import { api, ApiClientError } from '../../../lib/api';
import { useAuthStore } from '../../../store/auth';
import { useToastStore } from '../../../store/toast';
import { Badge, Card } from '../../ui/Primitives';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import type { TenantDetailDTO } from './types';

interface AdminPlanItem {
  id: string;
  code: string;
  name: string;
  monthlyPriceCents: number;
  maxUsers: number;
  maxWorkspaces: number;
  maxAgents: number;
  maxActiveWorkflows: number;
  monthlyAiCredits: number;
  features?: Record<string, unknown>;
}

export function TenantProductSection({ org }: { org: TenantDetailDTO }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const user = useAuthStore((s) => s.user);
  // Plan overrides need billing:manage on the server; without it, show the plan read-only.
  const canManageBilling = hasAdminPermission(
    Boolean(user?.isPlatformAdmin),
    user?.adminPermissions,
    'admin:billing:manage'
  );

  const plansQuery = useQuery({
    queryKey: ['admin-plans'],
    queryFn: () => api.get<AdminPlanItem[]>('/admin/plans'),
    enabled: canManageBilling,
  });

  const [subForm, setSubForm] = useState({
    planCode: org.subscription?.plan.code ?? '',
    status: org.subscription?.status ?? 'ACTIVE',
  });

  const [creditDelta, setCreditDelta] = useState('500');
  const [creditReason, setCreditReason] = useState('');
  // One key per intended adjustment: a retry or double-submit of the same values is deduplicated
  // server-side; changing the values or a successful apply starts a new adjustment.
  const [creditKey, setCreditKey] = useState(() => crypto.randomUUID());
  const [flagKey, setFlagKey] = useState('');

  useEffect(() => {
    setSubForm({
      planCode: org.subscription?.plan.code ?? plansQuery.data?.[0]?.code ?? '',
      status: org.subscription?.status ?? 'ACTIVE',
    });
  }, [org.id, org.subscription, plansQuery.data]);

  const subMutation = useMutation({
    mutationFn: () =>
      api.patch(`/admin/tenants/${org.id}/subscription`, {
        ...(subForm.planCode ? { planCode: subForm.planCode } : {}),
        ...(subForm.status ? { status: subForm.status } : {}),
        // Never send a credit balance from this form: a value loaded earlier would overwrite usage
        // since then. Balance changes go through the audited credit adjustment below.
      }),
    onSuccess: () => {
      pushToast({ title: 'Tenant subscription & quotas updated', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Subscription update failed', variant: 'error' }),
  });

  const creditAdjustMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/ai-usage/credit-adjustments', {
        organizationId: org.id,
        deltaCredits: Number(creditDelta),
        reason: creditReason.trim(),
        idempotencyKey: `tenant-${org.id}-${creditKey}`,
      }),
    onSuccess: () => {
      setCreditReason('');
      setCreditKey(crypto.randomUUID());
      pushToast({ title: 'AI credit balance adjusted atomically', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Credit adjustment failed', variant: 'error' }),
  });

  const upsertFlagMutation = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      api.post('/admin/feature-flags', {
        key,
        enabled,
        organizationId: org.id,
      }),
    onSuccess: () => {
      setFlagKey('');
      pushToast({ title: 'Tenant feature override saved', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Flag update failed', variant: 'error' }),
  });

  const deleteFlagMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/feature-flags/${id}`),
    onSuccess: () => {
      pushToast({ title: 'Tenant flag override removed', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
  });

  const plan = org.subscription?.plan;
  const quotas = [
    { label: 'Users', used: org._count.members, max: plan?.maxUsers ?? 0 },
    { label: 'Workspaces', used: org._count.workspaces, max: plan?.maxWorkspaces ?? 0 },
    { label: 'AI Agents', used: org._count.aiAgents, max: plan?.maxAgents ?? 0 },
    { label: 'Active Workflows', used: org._count.workflows, max: plan?.maxActiveWorkflows ?? 0 },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Plan Quotas vs. Current Usage
          </h3>
          <div className="space-y-2.5 text-xs">
            {quotas.map((q) => {
              const pct = q.max > 0 ? Math.min(100, Math.round((q.used / q.max) * 100)) : 0;
              return (
                <div key={q.label}>
                  <div className="flex justify-between mb-1">
                    <span className="font-medium text-[#111827]">{q.label}</span>
                    <span className="font-mono text-[#4B5563]">
                      {q.used} / {q.max || '—'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#F0F0F0] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${pct >= 90 ? 'bg-rose-500' : 'bg-[#059669]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[#F0F0F0]">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1.5">
              Plan Module Entitlements ({plan?.name ?? 'None'})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PLAN_ENTITLEMENT_CATALOG.map((ent) => {
                const enabled = Boolean(plan?.features?.[ent.key]);
                return (
                  <Badge key={ent.key} variant={enabled ? 'success' : 'neutral'}>
                    {ent.label}: {enabled ? 'ON' : 'OFF'}
                  </Badge>
                );
              })}
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Subscription Plan &amp; Limit Override
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {canManageBilling ? (<>
            <div>
              <label className="text-[11px] text-[#6B7280]">Plan Tier</label>
              <select
                value={subForm.planCode}
                onChange={(e) => setSubForm({ ...subForm, planCode: e.target.value })}
                className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                {(plansQuery.data ?? []).map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-[#6B7280]">Subscription Status</label>
              <select
                value={subForm.status}
                onChange={(e) => setSubForm({ ...subForm, status: e.target.value })}
                className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                {['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELLED', 'PAUSED'].map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            </>) : (<>
              <div>
                <span className="text-[11px] text-[#6B7280]">Plan Tier</span>
                <p className="h-9 mt-1 flex items-center text-xs">{org.subscription?.plan.name ?? 'No subscription'}</p>
              </div>
              <div>
                <span className="text-[11px] text-[#6B7280]">Subscription Status</span>
                <p className="h-9 mt-1 flex items-center text-xs">{org.subscription?.status ?? 'NONE'}</p>
              </div>
            </>)}
            <div>
              <span className="text-[11px] text-[#6B7280]">Credits Remaining</span>
              <p className="h-9 mt-1 flex items-center text-xs font-mono tabular-nums">
                {(org.subscription?.creditsRemaining ?? 0).toLocaleString()}
              </p>
              <p className="text-[11px] text-[#6B7280]">Change it with Atomic AI Credit Adjustment.</p>
            </div>
          </div>
          {canManageBilling ? (
            <Button size="sm" loading={subMutation.isPending} onClick={() => subMutation.mutate()}>
              Save Plan Override
            </Button>
          ) : (
            <p role="note" className="text-[11px] text-[#6B7280]">
              Changing the plan or status needs the Billing manage permission.
            </p>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Atomic AI Credit Adjustment
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              label="Delta Credits (+/-)"
              type="number"
              value={creditDelta}
              onChange={(e) => {
                setCreditDelta(e.target.value);
                setCreditKey(crypto.randomUUID());
              }}
            />
            <Input
              label="Audit Reason"
              placeholder="Support grant or invoice correction"
              value={creditReason}
              onChange={(e) => {
                setCreditReason(e.target.value);
                setCreditKey(crypto.randomUUID());
              }}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={creditReason.trim().length < 3 || Number(creditDelta) === 0}
            loading={creditAdjustMutation.isPending}
            onClick={() => creditAdjustMutation.mutate()}
          >
            Apply Credit Delta
          </Button>

          <div className="divide-y divide-[#F0F0F0] text-xs pt-2">
            {org.aiUsage.creditAdjustments.map((adj) => (
              <div key={adj.id} className="py-1.5 flex items-center justify-between">
                <span>
                  <span className="font-mono font-semibold">
                    {adj.deltaCredits > 0 ? `+${adj.deltaCredits}` : adj.deltaCredits}
                  </span>{' '}
                  · {adj.reason}
                </span>
                <span className="text-[11px] font-mono text-[#6B7280]">
                  {adj.balanceBefore} → {adj.balanceAfter}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Organization Feature Overrides ({org.featureFlags.length})
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={flagKey}
              onChange={(e) => setFlagKey(e.target.value)}
              placeholder="Flag key (e.g. customer.mcp.beta)"
              className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs font-mono"
            />
            <Button
              size="sm"
              disabled={flagKey.trim().length < 2}
              loading={upsertFlagMutation.isPending}
              onClick={() => upsertFlagMutation.mutate({ key: flagKey.trim(), enabled: true })}
            >
              Enable Override
            </Button>
          </div>
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {org.featureFlags.length === 0 ? (
              <p className="text-[#6B7280] py-3">Inheriting global rollout and plan flags only.</p>
            ) : (
              org.featureFlags.map((f) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-[#111827]">{f.key}</p>
                    {f.description && <p className="text-[11px] text-[#6B7280]">{f.description}</p>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => upsertFlagMutation.mutate({ key: f.key, enabled: !f.enabled })}
                    >
                      {f.enabled ? 'Enabled' : 'Disabled'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => deleteFlagMutation.mutate(f.id)}>
                      Remove
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
