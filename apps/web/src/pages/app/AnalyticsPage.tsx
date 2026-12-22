import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { BarChart3, DollarSign, Bot, Workflow, Users, FileSpreadsheet, Download, Sparkles, Building2, Copy } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import {
  CorbelCount,
  CorbelDonut,
} from '../../components/charts/CorbelCharts';
import { useCorbelPalette } from '../../styles/corbel-shell-theme';

type Tab = 'sales' | 'attribution' | 'agency' | 'leads' | 'revenue' | 'ai' | 'automation' | 'team' | 'reports';

export function AnalyticsPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId, accessToken } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [tab, setTab] = useState<Tab>('sales');
  const [palette] = useCorbelPalette();
  const [reportName, setReportName] = useState('');
  const [reportType, setReportType] = useState<'leads' | 'ai_usage'>('leads');

  const salesQuery = useQuery({
    queryKey: ['analytics-sales', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        pipelineName: string;
        actualWonRevenueCents: number;
        estimatedWeightedPipelineCents: number;
        forecastDisclaimer: string;
        funnel: Array<{ stageId: string; stageName: string; probability: number; leadCount: number; totalValueCents: number; weightedForecastCents: number }>;
      }>('/analytics/sales'),
    enabled: tab === 'sales' && Boolean(activeOrgId),
  });

  const leadsQuery = useQuery({
    queryKey: ['analytics-leads', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        totalLeads: number;
        bySource: Array<{ source: string; count: number }>;
        scoreDistribution: { cold: number; low: number; warm: number; hot: number; veryHot: number };
      }>('/analytics/leads'),
    enabled: tab === 'leads' && Boolean(activeOrgId),
  });

  const revenueQuery = useQuery({
    queryKey: ['analytics-revenue', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        crmClosedWonValueCents: number;
        crmDealsWonCount: number;
        subscriptionMrrCents: number;
        subscriptionArrCents: number;
        cashCollectedCents: number;
        outstandingInvoicesCents: number;
      }>('/analytics/revenue'),
    enabled: tab === 'revenue' && Boolean(activeOrgId),
  });

  const aiQuery = useQuery({
    queryKey: ['analytics-ai', activeOrgId],
    queryFn: () =>
      api.get<{
        approvalRatePercent: number;
        byProvider: Array<{ providerType: string; modelKey: string; _count: { id: number }; _sum: { inputTokens: number | null; outputTokens: number | null; estimatedCostUsd: number | null } }>;
      }>('/analytics/ai'),
    enabled: tab === 'ai' && Boolean(activeOrgId),
  });

  const autoQuery = useQuery({
    queryKey: ['analytics-automation', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{ totalExecutions: number; successRatePercent: number; averageDurationMs: number; pendingApprovals: number }>(
        '/analytics/automation'
      ),
    enabled: tab === 'automation' && Boolean(activeOrgId),
  });

  const teamQuery = useQuery({
    queryKey: ['analytics-team', activeOrgId],
    queryFn: () =>
      api.get<Array<{ userId: string; fullName: string; role: string; leadsAssigned: number; dealsWon: number; wonValueCents: number; openThreads: number }>>(
        '/analytics/team'
      ),
    enabled: tab === 'team' && Boolean(activeOrgId),
  });

  const reportsQuery = useQuery({
    queryKey: ['saved-reports', activeOrgId],
    queryFn: () => api.get<Array<{ id: string; name: string; reportType: string; createdAt: string }>>('/reports'),
    enabled: tab === 'reports' && Boolean(activeOrgId),
  });

  const attributionQuery = useQuery({
    queryKey: ['analytics-roi-attribution', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        totalAiSpendUsd: number;
        totalTelephonySpendUsd: number;
        totalSpendUsd: number;
        totalAiRequests: number;
        meetingsBooked: number;
        costPerBookedMeetingUsd: number | null;
        totalPipelineCents: number;
        aiInfluencedPipelineCents: number;
        aiInfluencedWonCents: number;
        aiInfluencedLeadsCount: number;
        roiMultiple: number | null;
        channelBreakdown: Array<{
          channel: string;
          conversations: number;
          pipelineCents: number;
          wonCents: number;
        }>;
        agentLeaderboard: Array<{
          agentId: string;
          name: string;
          role: string;
          status: string;
          executionMode: string;
          executions: number;
          spendUsd: number;
          avgLatencyMs: number;
        }>;
      }>('/analytics/roi-attribution'),
    enabled: tab === 'attribution' && Boolean(activeOrgId),
  });

  const agencyQuery = useQuery({
    queryKey: ['analytics-agency-rollup', activeOrgId],
    queryFn: () =>
      api.get<{
        workspaces: Array<{
          workspaceId: string;
          workspaceName: string;
          timezone: string;
          leadsCount: number;
          openThreads: number;
          aiReplies30d: number;
          meetings30d: number;
          pipelineValueCents: number;
          wonValueCents: number;
          aiSpend30dUsd: number;
          connectedMailboxes: number;
        }>;
        totals: {
          leadsCount: number;
          openThreads: number;
          aiReplies30d: number;
          meetings30d: number;
          pipelineValueCents: number;
          wonValueCents: number;
          aiSpend30dUsd: number;
        };
      }>('/analytics/agency-rollup'),
    enabled: tab === 'agency' && Boolean(activeOrgId),
  });

  const copyClientSnapshot = async (ws: {
    workspaceName: string;
    leadsCount: number;
    openThreads: number;
    aiReplies30d: number;
    meetings30d: number;
    pipelineValueCents: number;
    wonValueCents: number;
    aiSpend30dUsd: number;
    connectedMailboxes: number;
  }) => {
    const text = [
      `NEQTRA AI — Client Performance Snapshot (${ws.workspaceName})`,
      `Generated: ${new Date().toLocaleDateString()}`,
      `• Active Leads: ${ws.leadsCount}`,
      `• Open Inbox Threads: ${ws.openThreads}`,
      `• AI Replies Sent (30d): ${ws.aiReplies30d}`,
      `• Meetings Booked (30d): ${ws.meetings30d}`,
      `• Active Pipeline: $${(ws.pipelineValueCents / 100).toLocaleString()}`,
      `• Closed-Won Revenue: $${(ws.wonValueCents / 100).toLocaleString()}`,
      `• Connected Mailboxes: ${ws.connectedMailboxes}`,
      `• AI Compute Spend (30d): $${ws.aiSpend30dUsd.toFixed(2)}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      pushToast({ title: `Copied ${ws.workspaceName} client report`, variant: 'success' });
    } catch {
      pushToast({ title: 'Could not copy to clipboard', variant: 'error' });
    }
  };

  const createReportMutation = useMutation({
    mutationFn: () => api.post('/reports', { name: reportName, reportType }),
    onSuccess: () => {
      setReportName('');
      queryClient.invalidateQueries({ queryKey: ['saved-reports'] });
      pushToast({ title: 'Report saved', variant: 'success' });
    },
  });

  const exportReport = async (id: string, name: string) => {
    const res = await fetch(`/api/v1/reports/${id}/export`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(activeOrgId ? { 'X-Organization-Id': activeOrgId } : {}),
      },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-palette={palette} className="cb-scope space-y-5 pb-4">
      <div data-corbel-hero="" className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--cb-text)] tracking-[-0.025em]">
            Analytics & Revenue Intelligence
          </h1>
          <p className="text-xs text-[var(--cb-muted)] mt-0.5">
            Real-time sales funnel, revenue separation, AI performance, automation metrics, and
            exportable reports.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { id: 'sales', label: 'Sales Funnel', icon: BarChart3 },
          { id: 'attribution', label: 'AI ROI & Attribution', icon: Sparkles },
          { id: 'agency', label: 'Agency Command', icon: Building2 },
          { id: 'leads', label: 'Lead Intelligence', icon: Users },
          { id: 'revenue', label: 'Revenue Intelligence', icon: DollarSign },
          { id: 'ai', label: 'AI Performance', icon: Bot },
          { id: 'automation', label: 'Automation', icon: Workflow },
          { id: 'team', label: 'Team Performance', icon: Users },
          { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as Tab)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)] shadow-sm'
                  : 'bg-white/75 text-[var(--cb-muted)] border border-[var(--cb-line)] hover:bg-white hover:text-[var(--cb-text)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* SALES FUNNEL */}
      {tab === 'sales' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="cb-tile cb-mint p-5">
              <p className="text-xs font-semibold opacity-80">Actual Closed-Won Deal Value</p>
              <p className="text-[30px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                <CorbelCount
                  value={(salesQuery.data?.actualWonRevenueCents ?? 0) / 100}
                  format={(n) => `$${Math.round(n).toLocaleString()}`}
                />
              </p>
            </div>
            <div className="cb-tile cb-sky p-5">
              <p className="text-xs font-semibold opacity-80">Estimated Weighted Pipeline Forecast</p>
              <p className="text-[30px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                <CorbelCount
                  value={(salesQuery.data?.estimatedWeightedPipelineCents ?? 0) / 100}
                  format={(n) => `$${Math.round(n).toLocaleString()}`}
                />
              </p>
              <p className="text-[11px] opacity-75 mt-1">
                {salesQuery.data?.forecastDisclaimer}
              </p>
            </div>
          </div>
          <div className="cb-pane p-5">
            <h2 className="text-[15px] font-semibold text-[var(--cb-text)] mb-4">
              {salesQuery.data?.pipelineName ?? 'Sales Funnel'}
            </h2>
            {salesQuery.isLoading ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={salesQuery.data?.funnel ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,32,42,0.1)" vertical={false} />
                    <XAxis dataKey="stageName" tick={{ fontSize: 11, fill: '#4c5a65' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#4c5a65' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#14202a',
                        border: 'none',
                        borderRadius: '12px',
                        color: '#f3f7f8',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="leadCount" name="Leads" fill="var(--cb-primary)" radius={[10, 10, 4, 4]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LEAD INTELLIGENCE */}
      {tab === 'leads' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="cb-pane p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Leads by Attribution Source</h2>
            {leadsQuery.data?.bySource.map((s) => (
              <div key={s.source} className="flex items-center justify-between text-xs py-1.5 border-b border-[var(--cb-line)] last:border-b-0">
                <span className="font-medium text-[var(--cb-text)]">{s.source}</span>
                <Badge variant="neutral">{s.count}</Badge>
              </div>
            ))}
          </div>
          <div className="cb-pane p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Lead Score Distribution</h2>
            {leadsQuery.data && (
              <CorbelDonut
                emptyLabel="No scored leads yet"
                parts={[
                  { label: 'Very hot', value: leadsQuery.data.scoreDistribution.veryHot, colorVar: 'var(--cb-c3)' },
                  { label: 'Hot', value: leadsQuery.data.scoreDistribution.hot, colorVar: 'var(--cb-c4)' },
                  { label: 'Warm', value: leadsQuery.data.scoreDistribution.warm, colorVar: 'var(--cb-c2)' },
                  { label: 'Low', value: leadsQuery.data.scoreDistribution.low, colorVar: 'var(--cb-c5)' },
                  { label: 'Cold', value: leadsQuery.data.scoreDistribution.cold, colorVar: 'var(--cb-c1)' },
                ]}
              />
            )}
          </div>
        </div>
      )}

      {/* REVENUE INTELLIGENCE */}
      {tab === 'revenue' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="cb-tile cb-mint p-5">
            <p className="text-xs font-semibold opacity-80">CRM Closed-Won Value</p>
            <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
              <CorbelCount
                value={(revenueQuery.data?.crmClosedWonValueCents ?? 0) / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
            <p className="text-[11px] opacity-75 mt-1">
              {revenueQuery.data?.crmDealsWonCount ?? 0} deals won
            </p>
          </div>
          <div className="cb-tile cb-sky p-5">
            <p className="text-xs font-semibold opacity-80">Active Subscription MRR</p>
            <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
              <CorbelCount
                value={(revenueQuery.data?.subscriptionMrrCents ?? 0) / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
            <p className="text-[11px] opacity-75 mt-1">
              ARR: ${((revenueQuery.data?.subscriptionArrCents ?? 0) / 100).toLocaleString()}
            </p>
          </div>
          <div className="cb-tile cb-lemon p-5">
            <p className="text-xs font-semibold opacity-80">Verified Cash Collected</p>
            <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
              <CorbelCount
                value={(revenueQuery.data?.cashCollectedCents ?? 0) / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
          </div>
          <div className="cb-tile cb-coral p-5">
            <p className="text-xs font-semibold opacity-80">Outstanding Invoices</p>
            <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
              <CorbelCount
                value={(revenueQuery.data?.outstandingInvoicesCents ?? 0) / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
          </div>
        </div>
      )}

      {/* AI PERFORMANCE */}
      {tab === 'ai' && (
        <div className="space-y-4">
          <Card className="p-4 max-w-xs">
            <p className="text-xs text-[#6B7280]">Human Approval Acceptance Rate</p>
            <p className="text-2xl font-display font-bold mt-1 tabular-nums">
              {aiQuery.data?.approvalRatePercent ?? 0}%
            </p>
          </Card>
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#111827]">Usage & Estimated Cost by Model</h2>
            {aiQuery.data?.byProvider.map((row) => (
              <div key={`${row.providerType}-${row.modelKey}`} className="flex items-center justify-between text-xs py-2 border-b border-[#F3F4F6]">
                <span className="font-mono font-medium">
                  {row.providerType} · {row.modelKey}
                </span>
                <span className="text-[#4B5563] tabular-nums">
                  {row._count.id} reqs · ${(row._sum.estimatedCostUsd ?? 0).toFixed(5)} est.
                </span>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* AUTOMATION */}
      {tab === 'automation' && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <Card className="p-4">
            <p className="text-xs text-[#6B7280]">Total Executions</p>
            <p className="text-2xl font-display font-bold mt-1 tabular-nums">
              {autoQuery.data?.totalExecutions ?? 0}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-[#6B7280]">Success Rate</p>
            <p className="text-2xl font-display font-bold mt-1 tabular-nums text-[#059669]">
              {autoQuery.data?.successRatePercent ?? 0}%
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-[#6B7280]">Avg Duration</p>
            <p className="text-2xl font-display font-bold mt-1 tabular-nums">
              {autoQuery.data?.averageDurationMs ?? 0}ms
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-[#6B7280]">Pending Approvals</p>
            <p className="text-2xl font-display font-bold mt-1 tabular-nums text-[#D97706]">
              {autoQuery.data?.pendingApprovals ?? 0}
            </p>
          </Card>
        </div>
      )}

      {/* TEAM */}
      {tab === 'team' && (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8F9FB] border-b border-[#E5E7EB] text-[#6B7280]">
              <tr>
                <th className="p-3">Representative</th>
                <th className="p-3">Role</th>
                <th className="p-3">Assigned Leads</th>
                <th className="p-3">Deals Won</th>
                <th className="p-3">Won Value</th>
                <th className="p-3">Open Threads</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {teamQuery.data?.map((r) => (
                <tr key={r.userId}>
                  <td className="p-3 font-semibold text-[#111827]">{r.fullName}</td>
                  <td className="p-3"><Badge variant="neutral">{r.role}</Badge></td>
                  <td className="p-3 tabular-nums">{r.leadsAssigned}</td>
                  <td className="p-3 tabular-nums">{r.dealsWon}</td>
                  <td className="p-3 font-mono tabular-nums">${(r.wonValueCents / 100).toLocaleString()}</td>
                  <td className="p-3 tabular-nums">{r.openThreads}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* AI ROI & REVENUE ATTRIBUTION */}
      {tab === 'attribution' && (
        <div className="space-y-4">
          {attributionQuery.isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          ) : attributionQuery.data ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="cb-tile cb-mint p-5">
                  <p className="text-xs font-semibold opacity-80">AI-Influenced Pipeline</p>
                  <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                    ${(attributionQuery.data.aiInfluencedPipelineCents / 100).toLocaleString()}
                  </p>
                  <p className="text-[11px] opacity-75 mt-1">
                    {attributionQuery.data.aiInfluencedLeadsCount} deals touched by AI agents
                  </p>
                </div>
                <div className="cb-tile cb-sky p-5">
                  <p className="text-xs font-semibold opacity-80">Cost per Booked Meeting</p>
                  <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                    {attributionQuery.data.costPerBookedMeetingUsd !== null
                      ? `$${attributionQuery.data.costPerBookedMeetingUsd.toFixed(2)}`
                      : '—'}
                  </p>
                  <p className="text-[11px] opacity-75 mt-1">
                    {attributionQuery.data.meetingsBooked} meetings · ${attributionQuery.data.totalSpendUsd.toFixed(2)} total spend
                  </p>
                </div>
                <div className="cb-tile cb-lemon p-5">
                  <p className="text-xs font-semibold opacity-80">AI-Influenced Closed Won</p>
                  <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                    ${(attributionQuery.data.aiInfluencedWonCents / 100).toLocaleString()}
                  </p>
                  <p className="text-[11px] opacity-75 mt-1">
                    {attributionQuery.data.roiMultiple !== null
                      ? `${attributionQuery.data.roiMultiple}× return on AI spend`
                      : 'Tracked from won stages'}
                  </p>
                </div>
                <div className="cb-tile cb-coral p-5">
                  <p className="text-xs font-semibold opacity-80">Total AI + Voice Spend</p>
                  <p className="text-[28px] font-bold mt-1.5 tabular-nums tracking-[-0.03em]">
                    ${attributionQuery.data.totalSpendUsd.toFixed(2)}
                  </p>
                  <p className="text-[11px] opacity-75 mt-1">
                    AI ${attributionQuery.data.totalAiSpendUsd.toFixed(2)} · Voice ${attributionQuery.data.totalTelephonySpendUsd.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-[#111827]">Channel Attribution Breakdown</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#E5E7EB] text-[#6B7280]">
                        <tr>
                          <th className="py-2 text-left">Channel</th>
                          <th className="py-2 text-right">Threads / Calls</th>
                          <th className="py-2 text-right">Pipeline</th>
                          <th className="py-2 text-right">Closed Won</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3F4F6]">
                        {attributionQuery.data.channelBreakdown.map((ch) => (
                          <tr key={ch.channel}>
                            <td className="py-2.5 font-medium capitalize text-[#111827]">{ch.channel}</td>
                            <td className="py-2.5 text-right tabular-nums">{ch.conversations}</td>
                            <td className="py-2.5 text-right tabular-nums">${(ch.pipelineCents / 100).toLocaleString()}</td>
                            <td className="py-2.5 text-right tabular-nums font-semibold text-emerald-700">
                              ${(ch.wonCents / 100).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>

                <Card className="p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-[#111827]">AI Agent ROI Leaderboard</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#E5E7EB] text-[#6B7280]">
                        <tr>
                          <th className="py-2 text-left">Agent</th>
                          <th className="py-2 text-left">Mode</th>
                          <th className="py-2 text-right">Runs</th>
                          <th className="py-2 text-right">Spend</th>
                          <th className="py-2 text-right">Avg Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3F4F6]">
                        {attributionQuery.data.agentLeaderboard.map((ag) => (
                          <tr key={ag.agentId}>
                            <td className="py-2.5 font-medium text-[#111827]">{ag.name}</td>
                            <td className="py-2.5">
                              <Badge variant={ag.executionMode === 'AUTONOMOUS' ? 'success' : 'neutral'}>
                                {ag.executionMode.replace(/_/g, ' ')}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right tabular-nums">{ag.executions}</td>
                            <td className="py-2.5 text-right tabular-nums">${ag.spendUsd.toFixed(3)}</td>
                            <td className="py-2.5 text-right tabular-nums">{ag.avgLatencyMs}ms</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* AGENCY MULTI-WORKSPACE COMMAND CENTER */}
      {tab === 'agency' && (
        <div className="space-y-4">
          {agencyQuery.isLoading ? (
            <Skeleton className="h-64" />
          ) : agencyQuery.data ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <Card className="p-4">
                  <p className="text-xs text-[#6B7280]">Active Workspaces</p>
                  <p className="text-2xl font-bold text-[#111827] mt-1 tabular-nums">
                    {agencyQuery.data.workspaces.length}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-[#6B7280]">Total Pipeline (All Clients)</p>
                  <p className="text-2xl font-bold text-[#111827] mt-1 tabular-nums">
                    ${(agencyQuery.data.totals.pipelineValueCents / 100).toLocaleString()}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-[#6B7280]">AI Replies Sent (30d)</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                    {agencyQuery.data.totals.aiReplies30d.toLocaleString()}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-[#6B7280]">Meetings Booked (30d)</p>
                  <p className="text-2xl font-bold text-[#111827] mt-1 tabular-nums">
                    {agencyQuery.data.totals.meetings30d.toLocaleString()}
                  </p>
                </Card>
              </div>

              <Card className="p-0 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">Multi-Workspace Agency Rollup</h2>
                    <p className="text-xs text-[#6B7280]">
                      Compare performance across every isolated client workspace and copy 1-click executive snapshots.
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F9FAFB] border-b border-[#E5E7EB] text-[#6B7280]">
                      <tr>
                        <th className="p-3 text-left">Workspace</th>
                        <th className="p-3 text-right">Leads</th>
                        <th className="p-3 text-right">Open Threads</th>
                        <th className="p-3 text-right">AI Replies (30d)</th>
                        <th className="p-3 text-right">Meetings (30d)</th>
                        <th className="p-3 text-right">Pipeline</th>
                        <th className="p-3 text-right">AI Spend (30d)</th>
                        <th className="p-3 text-right">Client Snapshot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F3F4F6]">
                      {agencyQuery.data.workspaces.map((ws) => (
                        <tr key={ws.workspaceId} className="hover:bg-[#F9FAFB]">
                          <td className="p-3">
                            <p className="font-semibold text-[#111827]">{ws.workspaceName}</p>
                            <p className="text-[11px] text-[#6B7280]">
                              {ws.connectedMailboxes} mailbox{ws.connectedMailboxes === 1 ? '' : 'es'} · {ws.timezone}
                            </p>
                          </td>
                          <td className="p-3 text-right tabular-nums">{ws.leadsCount}</td>
                          <td className="p-3 text-right tabular-nums">{ws.openThreads}</td>
                          <td className="p-3 text-right tabular-nums font-medium text-emerald-700">{ws.aiReplies30d}</td>
                          <td className="p-3 text-right tabular-nums font-medium">{ws.meetings30d}</td>
                          <td className="p-3 text-right tabular-nums">${(ws.pipelineValueCents / 100).toLocaleString()}</td>
                          <td className="p-3 text-right tabular-nums">${ws.aiSpend30dUsd.toFixed(2)}</td>
                          <td className="p-3 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => copyClientSnapshot(ws)}
                            >
                              <Copy className="h-3.5 w-3.5" /> Copy Report
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* REPORTS */}
      {tab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5 p-5 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-[#111827]">Create Exportable Report</h2>
            <Input
              label="Report Name"
              placeholder="Q4 Qualified Pipeline Export"
              value={reportName}
              onChange={(e) => setReportName(e.target.value)}
            />
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Dataset</label>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value as 'leads' | 'ai_usage')}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
              >
                <option value="leads">CRM Leads & Pipeline</option>
                <option value="ai_usage">AI Usage & Estimated Cost</option>
              </select>
            </div>
            <Button
              loading={createReportMutation.isPending}
              disabled={reportName.trim().length < 2}
              onClick={() => createReportMutation.mutate()}
              className="w-full"
            >
              Save Report
            </Button>
          </Card>

          <div className="lg:col-span-7 space-y-3">
            {reportsQuery.data?.map((rep) => (
              <Card key={rep.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#111827]">{rep.name}</p>
                  <p className="text-xs text-[#6B7280]">{rep.reportType}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => exportReport(rep.id, rep.name)}>
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
