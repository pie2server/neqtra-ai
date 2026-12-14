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
import { Badge, Card, EmptyState, Tabs } from '../../components/ui/Primitives';
import {
  ChartPanel,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#141414]">Executive Platform Overview</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Real database-backed business metrics, AI telemetry, and operational health across Neqtra AI.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs
            items={[
              { id: '7', label: '7 days' },
              { id: '30', label: '30 days' },
              { id: '90', label: '90 days' },
            ]}
            value={days}
            onChange={setDays}
          />
          <Link
            to="/admin/tenant"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141414] text-white text-xs font-medium hover:bg-[#262626]"
          >
            Tenant Control <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            to="/admin/studio/website"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#141414] hover:bg-[#F3F4F6]"
          >
            Experience Studio
          </Link>
          <Link
            to="/admin/feature-flags"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#141414] hover:bg-[#F3F4F6]"
          >
            <Flag className="h-3.5 w-3.5" /> Feature Flags
          </Link>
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
          {/* Business Metrics */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Business &amp; Subscription Telemetry ({o.days}d window)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard
                label="Estimated MRR / ARR"
                value={`$${(o.mrrCents / 100).toLocaleString()}`}
                subtext={`Est. ARR $${(o.arrCents / 100).toLocaleString()} · ${o.payingTenants} active paid`}
                icon={<DollarSign className="h-4 w-4" />}
              />
              <MetricCard
                label={`Collected Revenue (${o.days}d)`}
                value={`$${((o.revenueActual?.collectedCents ?? 0) / 100).toLocaleString()}`}
                subtext={`${o.revenueActual?.failedPaymentsCount ?? 0} failed · $${((o.revenueActual?.refundedCents ?? 0) / 100).toFixed(2)} refunded`}
                icon={<Receipt className="h-4 w-4" />}
                tone={(o.revenueActual?.failedPaymentsCount ?? 0) > 0 ? 'warning' : 'success'}
              />
              <MetricCard
                label="Organizations & Workspaces"
                value={`${o.totalTenants} / ${o.totalWorkspaces}`}
                subtext={`${o.activeTenants} active · ${o.trialTenants} trial · ${o.suspendedTenants} suspended`}
                icon={<Building2 className="h-4 w-4" />}
              />
              <MetricCard
                label="Users & Signups"
                value={o.totalUsers}
                subtext={`+${o.newRegistrations} registered · ${o.activeUsersWindow} logged in`}
                icon={<Users className="h-4 w-4" />}
              />
            </div>
          </section>

          {/* AI & Operations Metrics */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              AI Runtime &amp; Platform Infrastructure
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
                value={`${totalWaitingQueue} active/queued`}
                subtext={`${totalFailedQueue} failed DLQ jobs · Redis ${o.platformOps?.redisConnected ? 'connected' : 'offline'}`}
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

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <ChartPanel
              title="AI Usage by Model & Provider"
              subtitle={`Actual recorded requests in the last ${o.days} days`}
              className="lg:col-span-2"
              action={
                <Link to="/admin/ai-usage" className="text-xs font-medium text-[#17823E] hover:underline">
                  Full AI ledger
                </Link>
              }
            >
              {o.usageByModel && o.usageByModel.length > 0 ? (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={o.usageByModel} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEF" />
                      <XAxis dataKey="modelKey" tick={{ fontSize: 11, fill: '#6B7280' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E5E5E5' }}
                      />
                      <Bar dataKey="requests" name="Requests" fill="#17823E" radius={[4, 4, 0, 0]} />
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
            </ChartPanel>

            <Card className="p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#141414]">Live Infrastructure</h3>
                  <Badge variant={h?.redis?.connected ? 'success' : 'warning'}>
                    <Activity className="h-3 w-3" /> {h?.status ?? 'checking'}
                  </Badge>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-[#F3F4F6]">
                    <span className="text-[#6B7280]">PostgreSQL Latency</span>
                    <span className="font-mono font-medium">{h?.database.latencyMs ?? 0} ms</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-[#F3F4F6]">
                    <span className="text-[#6B7280]">Redis Status</span>
                    <span className="font-mono font-medium">
                      {h?.redis?.connected ? `OK (${h.redis.latencyMs ?? 0}ms)` : 'Disconnected'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-[#F3F4F6]">
                    <span className="text-[#6B7280]">Subscription Split</span>
                    <span className="font-mono">
                      {o.subscriptionsBreakdown?.active ?? 0}A / {o.subscriptionsBreakdown?.trial ?? 0}T /{' '}
                      {o.subscriptionsBreakdown?.cancelled ?? 0}C
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-[#6B7280]">CRM Entities</span>
                    <span className="font-mono">
                      {o.totalLeads} leads · {o.totalConversations} threads
                    </span>
                  </div>
                </div>
              </div>
              <Link
                to="/admin/system-health"
                className="inline-flex items-center justify-center gap-1.5 w-full py-2 rounded-lg border border-[#E5E5E5] text-xs font-medium text-[#141414] hover:bg-[#FAFAFA]"
              >
                <Layers className="h-3.5 w-3.5" /> Inspect System Health
              </Link>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#141414]">Recent Organizations</h3>
                <Link to="/admin/organizations" className="text-xs font-medium text-[#17823E] hover:underline">
                  View all
                </Link>
              </div>
              <div className="divide-y divide-[#F0F0F0]">
                {o.recentTenants.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#141414] truncate">{t.name}</p>
                      <p className="text-[11px] text-[#6B7280]">
                        {t._count.members} members · {t._count.workspaces} workspaces ·{' '}
                        {t.subscription?.plan?.name ?? 'No plan'}
                      </p>
                    </div>
                    <StatusIndicator status={t.status} />
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#141414]">Recent Users</h3>
                <Link to="/admin/users" className="text-xs font-medium text-[#17823E] hover:underline">
                  Manage users
                </Link>
              </div>
              <div className="divide-y divide-[#F0F0F0]">
                {o.recentUsers.map((u) => (
                  <div key={u.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#141414] truncate">{u.fullName}</p>
                      <p className="text-[11px] text-[#6B7280] truncate">{u.email}</p>
                    </div>
                    {u.isPlatformAdmin ? <Badge variant="brand">Admin</Badge> : <Badge variant="neutral">User</Badge>}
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
