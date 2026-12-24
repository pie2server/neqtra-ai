import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, Cpu, DollarSign, Plus, Zap } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Card, Tabs } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import {
  ChartPanel,
  ErrorState,
  LoadingSkeleton,
} from '../../components/admin/AdminPrimitives';
import { CorbelCount } from '../../components/charts/CorbelCharts';
import { AdminDataTable } from '../../components/admin/AdminDataTable';

interface AiUsageDTO {
  days: number;
  summary: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
    maxLatencyMs: number;
  };
  byModel: Array<{
    providerType: string;
    modelKey: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
  }>;
  byOrganization: Array<{
    organizationId: string;
    organizationName: string;
    creditsRemaining: number | null;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;
  adjustments: Array<{
    id: string;
    deltaCredits: number;
    balanceBefore: number;
    balanceAfter: number;
    reason: string;
    idempotencyKey: string;
    createdAt: string;
    organization?: { name: string };
    adminUser?: { email: string };
  }>;
}

export function AdminAiUsagePage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [form, setForm] = useState({
    organizationId: '',
    deltaCredits: '500',
    reason: '',
    idempotencyKey: `adj_${Date.now()}`,
  });

  const orgsQuery = useQuery({
    queryKey: ['admin-orgs-mini'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/admin/tenants?limit=500'),
  });

  const aiQuery = useQuery({
    queryKey: ['admin-ai-usage', days],
    queryFn: () => api.get<AiUsageDTO>(`/admin/ai-usage?days=${days}`),
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/ai-usage/credit-adjustments', {
        organizationId: form.organizationId,
        deltaCredits: Number(form.deltaCredits),
        reason: form.reason,
        idempotencyKey: form.idempotencyKey,
      }),
    onSuccess: () => {
      pushToast({ title: 'Atomic AI credit adjustment committed & audited', variant: 'success' });
      setAdjustOpen(false);
      setForm({
        organizationId: '',
        deltaCredits: '500',
        reason: '',
        idempotencyKey: `adj_${Date.now()}`,
      });
      void qc.invalidateQueries({ queryKey: ['admin-ai-usage'] });
    },
    onError: (e) =>
      pushToast({
        title: e instanceof ApiClientError ? e.message : 'Credit adjustment failed',
        variant: 'error',
      }),
  });

  const d = aiQuery.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">AI Usage, Costs &amp; Credits Ledger</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track token volume, model latency, provider expenditure estimates vs. workspace credits, and atomic credit adjustments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs
            items={[
              { id: '7', label: '7d' },
              { id: '30', label: '30d' },
              { id: '90', label: '90d' },
            ]}
            value={days}
            onChange={setDays}
          />
          <Button
            size="sm"
            onClick={() => {
              setForm((f) => ({ ...f, idempotencyKey: `adj_${crypto.randomUUID().slice(0, 12)}` }));
              setAdjustOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Adjust Credits
          </Button>
        </div>
      </div>

      {aiQuery.isError ? (
        <ErrorState onRetry={() => aiQuery.refetch()} />
      ) : aiQuery.isLoading || !d ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="cb-tile cb-sky p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5" /> AI Requests ({d.days}d)
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount value={d.summary.requests} />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">Verified persisted completions</p>
            </div>
            <div className="cb-tile cb-mint p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5" /> Total Tokens (In / Out)
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount value={d.summary.inputTokens + d.summary.outputTokens} />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                {d.summary.inputTokens.toLocaleString()} in · {d.summary.outputTokens.toLocaleString()} out
              </p>
            </div>
            <div className="cb-tile cb-lemon p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <DollarSign className="h-3.5 w-3.5" /> Est. Provider Token Cost
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount
                  value={d.summary.estimatedCostUsd}
                  format={(n) => `$${n.toFixed(4)}`}
                />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                Distinct from internal customer credits
              </p>
            </div>
            <div className="cb-tile cb-coral p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <Coins className="h-3.5 w-3.5" /> Avg / Peak Latency
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                {d.summary.avgLatencyMs} ms
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                Max observed: {d.summary.maxLatencyMs} ms
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartPanel title="Usage by Model" subtitle="Requests per LLM model key">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={d.byModel}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,32,42,0.08)" vertical={false} />
                    <XAxis dataKey="modelKey" tick={{ fontSize: 11, fill: '#4c5a65' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#4c5a65' }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#14202a',
                        border: 'none',
                        borderRadius: 12,
                        color: '#f3f7f8',
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="requests" fill="var(--cb-primary)" radius={[10, 10, 4, 4]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <Card className="p-5">
              <h3 className="text-sm font-semibold text-[#111827] mb-3">Usage by Organization</h3>
              <div className="divide-y divide-[#F0F0F0] text-xs max-h-56 overflow-y-auto">
                {d.byOrganization.length === 0 ? (
                  <p className="text-[#6B7280] py-6 text-center">No organization AI usage in window.</p>
                ) : (
                  d.byOrganization.map((o) => (
                    <div key={o.organizationId} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#111827]">{o.organizationName}</p>
                        <p className="text-[11px] text-[#6B7280]">
                          {o.requests} reqs · {(o.inputTokens + o.outputTokens).toLocaleString()} tokens
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <p>${o.estimatedCostUsd.toFixed(4)}</p>
                        <p className="text-[11px] text-[#059669]">
                          {o.creditsRemaining?.toLocaleString() ?? '0'} cr left
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#111827]">Audited Credit Adjustment Ledger</h3>
            <AdminDataTable
              rows={d.adjustments}
              rowKey={(a) => a.id}
              emptyTitle="No manual credit adjustments yet"
              emptyDescription="Use 'Adjust Credits' for atomic, idempotent, audited balance changes."
              columns={[
                {
                  key: 'org',
                  header: 'Organization',
                  render: (a) => <span className="font-semibold">{a.organization?.name ?? '—'}</span>,
                },
                {
                  key: 'delta',
                  header: 'Delta',
                  render: (a) => (
                    <span className="font-mono font-bold">
                      {a.deltaCredits > 0 ? `+${a.deltaCredits}` : a.deltaCredits}
                    </span>
                  ),
                },
                {
                  key: 'balance',
                  header: 'Balance Transition',
                  render: (a) => (
                    <span className="font-mono text-xs">
                      {a.balanceBefore.toLocaleString()} → {a.balanceAfter.toLocaleString()}
                    </span>
                  ),
                },
                { key: 'reason', header: 'Reason', render: (a) => <span>{a.reason}</span> },
                {
                  key: 'admin',
                  header: 'Admin / Time',
                  align: 'right',
                  render: (a) => (
                    <span className="text-[11px] text-[#6B7280]">
                      {a.adminUser?.email} · {new Date(a.createdAt).toLocaleString()}
                    </span>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}

      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Atomic AI Credit Adjustment"
        description="Idempotent database transaction enforcing non-negative balances and audit logging."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setAdjustOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={adjustMutation.isPending}
              disabled={!form.organizationId || !form.reason.trim()}
              onClick={() => adjustMutation.mutate()}
            >
              Commit Adjustment
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-[#111827]">Organization</label>
            <select
              value={form.organizationId}
              onChange={(e) => setForm((f) => ({ ...f, organizationId: e.target.value }))}
              className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E7EB] text-xs bg-white"
            >
              <option value="">Select organization...</option>
              {(orgsQuery.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Credit Delta (positive to grant, negative to deduct)"
            type="number"
            value={form.deltaCredits}
            onChange={(e) => setForm((f) => ({ ...f, deltaCredits: e.target.value }))}
          />
          <Input
            label="Audit Reason"
            value={form.reason}
            onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Enterprise onboarding grant / support credit"
          />
          <Input
            label="Idempotency Key"
            value={form.idempotencyKey}
            onChange={(e) => setForm((f) => ({ ...f, idempotencyKey: e.target.value }))}
          />
        </div>
      </Modal>
    </div>
  );
}
