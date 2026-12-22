import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Bot,
  Building2,
  Cpu,
  DollarSign,
  Flag,
  Layers,
  MailWarning,
  Receipt,
  Users,
  Workflow,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, ApiClientError } from '../../lib/api';
import { Badge, Card, EmptyState } from '../../components/ui/Primitives';
import {
  ChartPanel,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';
import {
  CorbelCount,
  CorbelDonut,
  CorbelGauge,
} from '../../components/charts/CorbelCharts';

interface OverviewDTO {
  days: number;
  totalTenants: number;
  activeTenants: number;
  payingTenants: number;
  trialTenants: number;
  suspendedTenants: number;
  totalUsers: number;
  activeUsersWindow: number;
  newRegistrations: number;
  totalWorkspaces: number;
  totalLeads: number;
  totalConversations: number;
  totalMeetings: number;
  mrrCents: number;
  arrCents: number;
  subscriptionsBreakdown?: {
    active: number;
    trial: number;
    cancelled: number;
    pastDue: number;
  };
  trialFunnel?: {
    activeTrials: number;
    expiringSoon: number;
    expiredTrials: number;
    paidActive: number;
  };
  workerTelemetry?: {
    running: boolean;
    bullmqRunning: boolean;
    shuttingDown: boolean;
    processedSequenceSteps: number;
    stoppedSequences: number;
    failedDeliveries: number;
    slaEscalations?: number;
    mailboxesPausedByBounce?: number;
    lastRunAt: string;
  };
  revenueActual?: {
    collectedCents: number;
    collectedCount: number;
    failedPaymentsCount: number;
    refundedCents: number;
    refundedCount: number;
  };
  aiRequests: number;
  totalTokens: number;
  estimatedAiCostUsd: number;
  aiWindow?: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  usageByModel?: Array<{
    providerType: string;
    modelKey: string;
    requests: number;
    tokens: number;
    estimatedCostUsd: number;
  }>;
  agentsHealth?: {
    executionsWindow: number;
    failedWindow: number;
    successRate: number | null;
  };
  workflowExecutions: number;
  platformOps?: {
    redisConnected: boolean;
    bullmqAvailable: boolean;
    queues: Record<string, { waiting: number; active: number; delayed: number; failed: number }>;
    emailFailuresCount: number;
    integrationErrorsCount: number;
  };
  recentTenants: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    createdAt: string;
    subscription?: { plan?: { name: string } | null } | null;
    _count: { members: number; workspaces: number };
  }>;
  recentUsers: Array<{
    id: string;
    email: string;
    fullName: string;
    isPlatformAdmin: boolean;
    createdAt: string;
  }>;
}

export function AdminOverviewPage() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30');

  const overviewQuery = useQuery({
    queryKey: ['admin-overview', days],
    queryFn: () => api.get<OverviewDTO>(`/admin/overview?days=${days}`),
  });

  const healthQuery = useQuery({
    queryKey: ['admin-health'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        redis?: { connected: boolean; latencyMs?: number };
        process: { uptimeSec: number; rssMb: number; heapUsedMb: number; nodeVersion: string };
      }>('/admin/system-health'),
  });

  const o = overviewQuery.data;
  const h = healthQuery.data;
  const totalFailedQueue = Object.values(o?.platformOps?.queues ?? {}).reduce(
    (s, q) => s + q.failed,
    0
  );
  const totalWaitingQueue = Object.values(o?.platformOps?.queues ?? {}).reduce(
    (s, q) => s + q.waiting + q.active + q.delayed,
    0
  );

  return (
    <div className="space-y-6">
      {/* Executive Command Hero Banner */}
      <div
        data-corbel-hero=""
        className="relative overflow-hidden rounded-[22px] text-white p-5 sm:p-6 border border-white/15 shadow-[0_20px_44px_-22px_rgba(15,35,50,0.45)]"
        style={{
          background:
            'var(--admin-banner-bg, linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%))',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/12 border border-white/20 text-[11px] font-semibold text-white/95 mb-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#a7e1ca] animate-pulse" />
              Live Control Plane Telemetry
            </div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-[-0.025em]">
              Executive Platform Overview
            </h1>
            <p className="text-xs sm:text-[13px] text-white/75 mt-1 max-w-2xl">
              Real-time business metrics, AI runtime consumption, and infrastructure health across Neqtra AI.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-full bg-white/12 border border-white/15">
              {(['7', '30', '90'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
                    days === d
                      ? 'bg-white text-[#14202a] shadow-sm'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
            <Link
              to="/admin/tenant"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-[#14202a] text-xs font-semibold hover:bg-white/90 transition-colors shadow-sm"
            >
              Tenant Control <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/admin/studio/website"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/20 bg-white/10 text-xs font-medium text-white hover:bg-white/20 transition-colors"
            >
              Experience Studio
            </Link>
            <Link
              to="/admin/feature-flags"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/20 bg-white/10 text-xs font-medium text-white hover:bg-white/20 transition-colors"
            >
              <Flag className="h-3.5 w-3.5 text-[#a7e1ca]" /> Feature Flags
            </Link>
          </div>
        </div>
      </div>

      {overviewQuery.isError ? (
        <ErrorState
          message={
            overviewQuery.error instanceof ApiClientError
              ? overviewQuery.error.message
              : 'Unable to fetch executive overview'
          }
          onRetry={() => overviewQuery.refetch()}
        />
      ) : overviewQuery.isLoading || !o ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* Business Metrics (Corbel Pastel Tiles) */}
          <section className="space-y-3">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-[var(--cb-muted)]">
              Business &amp; Subscription Telemetry ({o.days}d window)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="cb-tile cb-sky p-5 flex flex-col justify-between gap-2">
                <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                  <DollarSign className="h-3.5 w-3.5" /> Estimated MRR
                </p>
                <p className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums">
                  <CorbelCount value={o.mrrCents / 100} format={(n) => `$${Math.round(n).toLocaleString()}`} />
                </p>
                <p className="text-[11.5px] opacity-75">
                  Est. ARR ${(o.arrCents / 100).toLocaleString()} · {o.payingTenants} active paid
                </p>
              </div>
              <div className="cb-tile cb-mint p-5 flex flex-col justify-between gap-2">
                <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                  <Receipt className="h-3.5 w-3.5" /> Collected Revenue ({o.days}d)
                </p>
                <p className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums">
                  <CorbelCount
                    value={(o.revenueActual?.collectedCents ?? 0) / 100}
                    format={(n) => `$${Math.round(n).toLocaleString()}`}
                  />
                </p>
                <p className="text-[11.5px] opacity-75">
                  {o.revenueActual?.failedPaymentsCount ?? 0} failed · $
                  {((o.revenueActual?.refundedCents ?? 0) / 100).toFixed(2)} refunded
                </p>
              </div>
              <div className="cb-tile cb-lemon p-5 flex flex-col justify-between gap-2">
                <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" /> Organizations / Workspaces
                </p>
                <p className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums">
                  {o.totalTenants} / {o.totalWorkspaces}
                </p>
                <p className="text-[11.5px] opacity-75">
                  {o.activeTenants} active · {o.trialTenants} trial · {o.suspendedTenants} suspended
                </p>
              </div>
              <div className="cb-tile cb-coral p-5 flex flex-col justify-between gap-2">
                <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" /> Users &amp; Signups
                </p>
                <p className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums">
                  <CorbelCount value={o.totalUsers} />
                </p>
                <p className="text-[11.5px] opacity-75">
                  +{o.newRegistrations} registered · {o.activeUsersWindow} logged in
                </p>
              </div>
            </div>
          </section>

          {/* AI & Operations Metrics */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              AI Runtime &amp; Platform Infrastructure
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <MetricCard
                label={`AI Requests (${o.days}d)`}
                value={(o.aiWindow?.requests ?? o.aiRequests).toLocaleString()}
                subtext={`${((o.aiWindow?.inputTokens ?? 0) + (o.aiWindow?.outputTokens ?? 0)).toLocaleString()} tokens · est. $${(o.aiWindow?.estimatedCostUsd ?? o.estimatedAiCostUsd).toFixed(4)}`}
                icon={<Cpu className="h-4 w-4" />}
              />
              <MetricCard
                label={`Agent Executions (${o.days}d)`}
                value={o.agentsHealth?.executionsWindow ?? 0}
                subtext={
                  o.agentsHealth?.successRate !== null && o.agentsHealth?.successRate !== undefined
                    ? `${o.agentsHealth.successRate}% success · ${o.agentsHealth.failedWindow} failed`
                    : `${o.workflowExecutions} workflow runs total`
                }
                icon={<Bot className="h-4 w-4" />}
              />
              <MetricCard
                label="BullMQ Queues & Jobs"
                value={totalWaitingQueue}
                subtext={`active/queued · ${totalFailedQueue} failed · Redis ${o.platformOps?.redisConnected ? 'OK' : 'offline'}`}
                icon={<Workflow className="h-4 w-4" />}
                tone={totalFailedQueue > 0 || !o.platformOps?.redisConnected ? 'warning' : 'success'}
              />
              <MetricCard
                label="Integration & Mail Failures"
                value={`${o.platformOps?.integrationErrorsCount ?? 0} / ${o.platformOps?.emailFailuresCount ?? 0}`}
                subtext="Error integrations / Failed outbound messages"
                icon={<MailWarning className="h-4 w-4" />}
                tone={(o.platformOps?.emailFailuresCount ?? 0) > 0 ? 'warning' : 'default'}
              />
            </div>
          </section>

          {/* 24/7 Background Worker Telemetry & 14-Day Trial Lifecycle Funnel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {o.workerTelemetry && (
              <div className="cb-pane p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--cb-text)]">
                      24/7 Background Worker &amp; Guardrails
                    </h3>
                    <p className="text-[11px] text-[var(--cb-muted)]">
                      Last tick:{' '}
                      {o.workerTelemetry.lastRunAt && Date.parse(o.workerTelemetry.lastRunAt) > 0
                        ? new Date(o.workerTelemetry.lastRunAt).toLocaleTimeString()
                        : 'Pending'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={o.workerTelemetry.running ? 'success' : 'danger'}>
                      {o.workerTelemetry.running ? 'Worker Running' : 'Stopped'}
                    </Badge>
                    <Badge variant={o.workerTelemetry.bullmqRunning ? 'brand' : 'neutral'}>
                      {o.workerTelemetry.bullmqRunning ? 'BullMQ' : 'PG Fallback'}
                    </Badge>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-xl p-2.5" style={{ background: 'var(--cb-well)' }}>
                    <p className="text-[10.5px] text-[var(--cb-muted)]">Seq Steps</p>
                    <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                      {o.workerTelemetry.processedSequenceSteps}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5" style={{ background: 'var(--cb-well)' }}>
                    <p className="text-[10.5px] text-[var(--cb-muted)]">SLA Escalations</p>
                    <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                      {o.workerTelemetry.slaEscalations ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5" style={{ background: 'var(--cb-well)' }}>
                    <p className="text-[10.5px] text-[var(--cb-muted)]">Bounce Paused</p>
                    <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                      {o.workerTelemetry.mailboxesPausedByBounce ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5" style={{ background: 'var(--cb-well)' }}>
                    <p className="text-[10.5px] text-[var(--cb-muted)]">Failed Sends</p>
                    <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                      {o.workerTelemetry.failedDeliveries}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {o.trialFunnel && (
              <div className="cb-pane p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--cb-text)]">
                      14-Day Trial Lifecycle Funnel
                    </h3>
                    <p className="text-[11px] text-[var(--cb-muted)]">
                      Automated credit freeze &amp; owner renewal alerts
                    </p>
                  </div>
                  <Badge variant="brand">
                    {o.trialFunnel.activeTrials + o.trialFunnel.paidActive > 0
                      ? `${Math.round(
                          (o.trialFunnel.paidActive /
                            (o.trialFunnel.activeTrials + o.trialFunnel.paidActive)) *
                            100
                        )}% paid share`
                      : 'No subscriptions'}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-xl p-2.5" style={{ background: 'var(--cb-well)' }}>
                    <p className="text-[10.5px] text-[var(--cb-muted)]">Active Trials</p>
                    <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                      {o.trialFunnel.activeTrials}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5 bg-amber-50/90 border border-amber-200/70">
                    <p className="text-[10.5px] text-amber-800">Expiring ≤ 3d</p>
                    <p className="text-base font-bold tabular-nums text-amber-900">
                      {o.trialFunnel.expiringSoon}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5 bg-rose-50/90 border border-rose-200/70">
                    <p className="text-[10.5px] text-rose-800">Expired / Frozen</p>
                    <p className="text-base font-bold tabular-nums text-rose-900">
                      {o.trialFunnel.expiredTrials}
                    </p>
                  </div>
                  <div className="rounded-xl p-2.5 bg-emerald-50/90 border border-emerald-200/70">
                    <p className="text-[10.5px] text-emerald-800">Paid Active</p>
                    <p className="text-base font-bold tabular-nums text-emerald-900">
                      {o.trialFunnel.paidActive}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="cb-ocean p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[15px] font-semibold">Platform Health</h3>
                  <p className="text-[11.5px] opacity-75">Live infra &amp; agent reliability</p>
                </div>
                <Badge variant={h?.redis?.connected ? 'success' : 'warning'}>
                  <Activity className="h-3 w-3" /> {h?.status ?? 'checking'}
                </Badge>
              </div>
              <CorbelGauge
                score={Math.min(
                  100,
                  Math.max(
                    0,
                    Math.round(
                      (h?.redis?.connected ? 45 : 15) +
                        (totalFailedQueue === 0 ? 25 : 10) +
                        (o.agentsHealth?.successRate !== null && o.agentsHealth?.successRate !== undefined
                          ? o.agentsHealth.successRate * 0.3
                          : 25)
                    )
                  )
                )}
                label="Platform health score"
              />
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between py-1 border-b border-white/15">
                  <span className="opacity-75">PostgreSQL Latency</span>
                  <span className="font-mono font-semibold">{h?.database.latencyMs ?? 0} ms</span>
                </div>
                <div className="flex justify-between py-1 border-b border-white/15">
                  <span className="opacity-75">Redis Status</span>
                  <span className="font-mono font-semibold">
                    {h?.redis?.connected ? `OK (${h.redis.latencyMs ?? 0}ms)` : 'Disconnected'}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="opacity-75">CRM Entities</span>
                  <span className="font-mono font-semibold">
                    {o.totalLeads} leads · {o.totalConversations} threads
                  </span>
                </div>
              </div>
              <Link
                to="/admin/system-health"
                className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 rounded-full bg-white text-[#14202a] text-xs font-semibold hover:bg-white/90 transition-colors"
              >
                <Layers className="h-3.5 w-3.5" /> Inspect System Health
              </Link>
            </div>

            <ChartPanel
              title="AI Usage by Model & Provider"
              subtitle={`Actual recorded requests in the last ${o.days} days`}
              className="lg:col-span-2"
              action={
                <Link
                  to="/admin/ai-usage"
                  style={{ color: 'var(--cb-primary-ink)' }}
                  className="text-xs font-semibold hover:underline"
                >
                  Full AI ledger →
                </Link>
              }
            >
              {o.usageByModel && o.usageByModel.length > 0 ? (
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={o.usageByModel} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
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
                      <Bar
                        dataKey="requests"
                        name="Requests"
                        fill="var(--cb-primary)"
                        radius={[10, 10, 4, 4]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  icon={<Cpu className="h-4 w-4" />}
                  title="No AI model telemetry in selected period"
                  description="AI request metrics appear once workspaces execute classifications or draft replies."
                />
              )}
              <div className="pt-4 mt-4 border-t border-[var(--cb-line)]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cb-muted)] mb-2">
                  Subscription Mix
                </p>
                <CorbelDonut
                  emptyLabel="No subscriptions yet"
                  parts={[
                    { label: 'Active paid', value: o.subscriptionsBreakdown?.active ?? 0, colorVar: 'var(--cb-c2)' },
                    { label: 'Trialing', value: o.subscriptionsBreakdown?.trial ?? 0, colorVar: 'var(--cb-c1)' },
                    { label: 'Past due', value: o.subscriptionsBreakdown?.pastDue ?? 0, colorVar: 'var(--cb-c4)' },
                    { label: 'Cancelled', value: o.subscriptionsBreakdown?.cancelled ?? 0, colorVar: 'var(--cb-c3)' },
                  ]}
                />
              </div>
            </ChartPanel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 rounded-2xl border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100">
                <h3 className="text-[14px] font-display font-bold text-slate-900">Recent Organizations</h3>
                <Link to="/admin/organizations" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700">
                  View all →
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {o.recentTenants.map((t) => (
                  <Link
                    key={t.id}
                    to={`/admin/tenant/${t.id}/overview`}
                    className="py-3 flex items-center justify-between gap-3 text-xs hover:bg-emerald-50/40 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-8 w-8 rounded-xl bg-slate-100 text-slate-700 font-bold text-[11px] flex items-center justify-center shrink-0 ring-1 ring-slate-200/80">
                        {t.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{t.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {t._count.members} members · {t._count.workspaces} workspaces ·{' '}
                          {t.subscription?.plan?.name ?? 'No plan'}
                        </p>
                      </div>
                    </div>
                    <StatusIndicator status={t.status} />
                  </Link>
                ))}
              </div>
            </Card>

            <Card className="p-5 rounded-[22px] border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)]">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-[var(--cb-line,rgba(20,32,42,0.09))]">
                <h3 className="text-[14px] font-display font-bold text-[var(--cb-text,#14202a)]">Recent Users</h3>
                <Link to="/admin/users" className="text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:opacity-80 transition-opacity">
                  Manage users →
                </Link>
              </div>
              <div className="divide-y divide-[var(--cb-line,rgba(20,32,42,0.07))]">
                {o.recentUsers.map((u) => (
                  <div key={u.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`h-8 w-8 rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 ${
                          u.isPlatformAdmin
                            ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                            : 'bg-[var(--cb-well,rgba(20,32,42,0.06))] text-[var(--cb-text,#14202a)] ring-1 ring-[var(--cb-line,rgba(20,32,42,0.09))]'
                        }`}
                      >
                        {(u.fullName || u.email).slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--cb-text,#14202a)] truncate">{u.fullName}</p>
                        <p className="text-[11px] text-[var(--cb-faint,#5f6d78)] truncate">{u.email}</p>
                      </div>
                    </div>
                    {u.isPlatformAdmin ? <Badge variant="brand">Platform Admin</Badge> : <Badge variant="neutral">User</Badge>}
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
