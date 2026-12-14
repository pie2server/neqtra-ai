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
  MetricCard,
} from '../../components/admin/AdminPrimitives';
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
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/admin/tenants'),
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
          <h1 className="text-xl font-display font-bold text-[#141414]">AI Usage, Costs &amp; Credits Ledger</h1>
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
            <MetricCard
              label={`AI Requests (${d.days}d)`}
              value={d.summary.requests.toLocaleString()}
              subtext="Verified persisted completions"
              icon={<Cpu className="h-4 w-4" />}
            />
            <MetricCard
              label="Total Tokens (In / Out)"
              value={(d.summary.inputTokens + d.summary.outputTokens).toLocaleString()}
              subtext={`${d.summary.inputTokens.toLocaleString()} in · ${d.summary.outputTokens.toLocaleString()} out`}
              icon={<Zap className="h-4 w-4" />}
            />
            <MetricCard
              label="Est. Provider Token Cost"
              value={`$${d.summary.estimatedCostUsd.toFixed(4)}`}
              subtext="Distinct from internal customer credits"
              icon={<DollarSign className="h-4 w-4" />}
            />
            <MetricCard
              label="Avg / Peak Latency"
              value={`${d.summary.avgLatencyMs} ms`}
              subtext={`Max observed: ${d.summary.maxLatencyMs} ms`}
              icon={<Coins className="h-4 w-4" />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartPanel title="Usage by Model" subtitle="Requests per LLM model key">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={d.byModel}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEF" />
                    <XAxis dataKey="modelKey" tick={{ fontSize: 11, fill: '#6B7280' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} allowDecimals={false} />
                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                    <Bar dataKey="requests" fill="#141414" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <Card className="p-5">
              <h3 className="text-sm font-semibold text-[#141414] mb-3">Usage by Organization</h3>
              <div className="divide-y divide-[#F0F0F0] text-xs max-h-56 overflow-y-auto">
                {d.byOrganization.length === 0 ? (
                  <p className="text-[#6B7280] py-6 text-center">No organization AI usage in window.</p>
                ) : (
                  d.byOrganization.map((o) => (
                    <div key={o.organizationId} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#141414]">{o.organizationName}</p>
                        <p className="text-[11px] text-[#6B7280]">
                          {o.requests} reqs · {(o.inputTokens + o.outputTokens).toLocaleString()} tokens
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <p>${o.estimatedCostUsd.toFixed(4)}</p>
                        <p className="text-[11px] text-[#17823E]">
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
            <h3 className="text-sm font-semibold text-[#141414]">Audited Credit Adjustment Ledger</h3>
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
            <label className="text-xs font-medium text-[#141414]">Organization</label>
            <select
              value={form.organizationId}
              onChange={(e) => setForm((f) => ({ ...f, organizationId: e.target.value }))}
              className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E5E5] text-xs bg-white"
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
