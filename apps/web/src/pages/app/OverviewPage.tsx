import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  Users,
  Inbox,
  Bot,
  CalendarCheck,
  Clock,
  TrendingUp,
  AlertCircle,
  RefreshCw,
  ArrowUpRight,
  ArrowRight,
  ArrowDownLeft,
  BarChart2,
  Check,
  X,
  Plus,
  Plug,
  PencilLine,
  Send,
  Mail,
  MessageSquare,
} from 'lucide-react';
import type { DashboardMetricsDTO, EffectiveAppExperienceDTO } from '@neqtra/types';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';

interface AgentSummaryDTO {
  id: string;
  name: string;
  type: string;
  status: string;
  executionMode: string;
}

const GRID_BG_STYLE = {
  backgroundImage:
    'linear-gradient(to right, rgba(17,24,39,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,24,39,0.035) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

const HATCHED_SQUARE_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, #E5E7EB 0px, #E5E7EB 2px, #F9FAFB 2px, #F9FAFB 5px)',
};

export function OverviewPage() {
  const navigate = useNavigate();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const [days, setDays] = useState(14);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [showHowItWorks, setShowHowItWorks] = useState(true);

  const dismissKey = `neqtra_dashboard_setup_dismissed_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [setupDismissed, setSetupDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(dismissKey) === '1';
    } catch {
      return false;
    }
  });

  const runtimeQuery = useQuery({
    queryKey: ['auth-runtime', activeOrgId],
    queryFn: () =>
      api.get<{ effectiveExperience?: EffectiveAppExperienceDTO }>('/auth/runtime'),
    enabled: Boolean(activeOrgId),
    staleTime: 15_000,
  });
  const dashExp = runtimeQuery.data?.effectiveExperience?.appExperience.dashboard;
  const widgetMap = new Map((dashExp?.widgets ?? []).map((w) => [w.key, w]));
  const isWidgetVisible = (key: string) => widgetMap.get(key as never)?.visible !== false;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', activeOrgId, activeWorkspaceId, days, selectedAgentId],
    queryFn: () =>
      api.get<DashboardMetricsDTO>(
        `/analytics/dashboard?days=${days}${selectedAgentId ? `&agentId=${encodeURIComponent(selectedAgentId)}` : ''}`
      ),
    enabled: Boolean(activeOrgId),
  });

  const agentsQuery = useQuery({
    queryKey: ['ai-agents', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<AgentSummaryDTO[]>('/ai/agents'),
    enabled: Boolean(activeOrgId),
  });

  const integrationsQuery = useQuery({
    queryKey: ['integrations-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<Array<{ id: string; status: string }>>('/integrations'),
    enabled: Boolean(activeOrgId),
  });

  const hasAgent = (agentsQuery.data?.length ?? 0) > 0;
  const hasConnectedTool =
    integrationsQuery.data?.some((c) => c.status === 'CONNECTED') ?? false;
  const hasDraftedReply =
    (data?.repliesAwaitingApproval ?? 0) + (data?.aiRepliesSent ?? 0) > 0;
  const hasSentReply = (data?.aiRepliesSent ?? 0) > 0;

  const setupSteps = [
    {
      num: '01',
      title: 'Create your first agent',
      description: 'Pick a starting point and answer a few questions.',
      done: hasAgent,
      to: '/app/setup',
      icon: MessageSquare,
    },
    {
      num: '02',
      title: 'Connect an outbound tool',
      description: 'Smartlead, Instantly, Gmail, Outlook and more. We verify the connection.',
      done: hasConnectedTool,
      to: '/app/integrations',
      icon: Plug,
    },
    {
      num: '03',
      title: 'Get your first reply drafted',
      description: 'Once a lead replies, the draft shows up in Unified Inbox.',
      done: hasDraftedReply,
      to: '/app/inbox',
      icon: PencilLine,
    },
    {
      num: '04',
      title: 'Send your first reply',
      description: 'Approve a draft (or let auto-send do it) and you are live.',
      done: hasSentReply,
      to: '/app/agents',
      icon: Send,
    },
  ];

  const completedSteps = setupSteps.filter((s) => s.done).length;
  const nextStep = setupSteps.find((s) => !s.done);
  const showSetupHero = !setupDismissed && completedSteps < setupSteps.length && isWidgetVisible('setup_hero');

  const isEmptyWorkspace =
    !isLoading &&
    !isError &&
    data !== undefined &&
    data.totalLeads === 0 &&
    data.totalConversations === 0;

  const handleDismissSetup = () => {
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // ignore storage errors
    }
    setSetupDismissed(true);
  };

  const kpis = data
    ? [
        { label: 'Total Leads', value: data.totalLeads, sub: `+${data.newLeadsToday} today`, icon: Users },
        { label: 'Conversations', value: data.totalConversations, sub: `${data.unreadConversations} unread`, icon: Inbox },
        { label: 'AI Replies Sent', value: data.aiRepliesSent, sub: `${data.activeAgents} active agents`, icon: Bot },
        { label: 'Awaiting Approval', value: data.repliesAwaitingApproval, sub: 'Human review queue', icon: Clock },
        { label: 'Qualified Leads', value: data.qualifiedLeads, sub: `${data.meetingsBooked} meetings booked`, icon: CalendarCheck },
        { label: 'Conversion Rate', value: `${data.conversionRate}%`, sub: 'Leads to meetings', icon: TrendingUp },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* ==================== SETUP HERO BANNER (NEW USERS) ==================== */}
      {showSetupHero && (
        <section
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
          style={GRID_BG_STYLE}
        >
          {/* Top Row */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280]">
                Setup
              </p>
              <h1 className="text-xl sm:text-2xl font-display font-bold text-[#111827] mt-1">
                {dashExp?.setupHeroTitle ?? 'Get your first agent live'}
              </h1>
              <p className="text-xs text-[#6B7280] mt-1 flex flex-wrap items-center gap-2">
                <span>
                  {dashExp?.setupHeroSubtitle ??
                    `Next: ${nextStep ? nextStep.title.toLowerCase() : 'all steps completed'}`}
                </span>
                <span className="text-[#D1D5DB]">·</span>
                <button
                  type="button"
                  onClick={() => setShowHowItWorks((v) => !v)}
                  className="font-medium text-[#111827] hover:underline"
                >
                  {showHowItWorks ? 'Hide how it works' : 'Show how it works'}
                </button>
              </p>
            </div>

            <div className="flex items-start gap-3 shrink-0">
              <div className="text-right">
                <p className="text-2xl sm:text-3xl font-display font-bold text-[#111827] leading-none tabular-nums">
                  {completedSteps}
                  <span className="text-[#9CA3AF] font-normal">/{setupSteps.length}</span>
                </p>
                <div className="flex items-center justify-end gap-1.5 mt-2">
                  {setupSteps.map((s) => {
                    const isCurrent = nextStep?.num === s.num;
                    return (
                      <span
                        key={s.num}
                        className={`h-2 w-2 rounded-sm transition-colors ${
                          s.done
                            ? 'bg-emerald-500'
                            : isCurrent
                              ? 'border border-[#111827] bg-white'
                              : 'bg-[#E5E7EB]'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissSetup}
                aria-label="Dismiss setup card"
                className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#111827] hover:bg-white/80 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 4-Step Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {setupSteps.map((s) => {
              const Icon = s.icon;
              const isCurrent = nextStep?.num === s.num;
              return (
                <div
                  key={s.num}
                  onClick={() => navigate(s.to)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') navigate(s.to);
                  }}
                  className={`rounded-xl p-4 transition-all cursor-pointer flex flex-col justify-between ${
                    isCurrent
                      ? 'bg-white border border-[#E5E7EB] shadow-[0_4px_16px_rgba(16,24,40,0.06)]'
                      : 'bg-white/60 border border-transparent hover:bg-white hover:border-[#E5E7EB]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div
                        className={`h-9 w-9 rounded-xl flex items-center justify-center ${
                          s.done
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : isCurrent
                              ? 'bg-[#111827] text-white'
                              : 'bg-white text-[#6B7280] border border-[#E5E7EB]'
                        }`}
                      >
                        {s.done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </div>
                    </div>
                    <p className="text-[11px] font-mono text-[#9CA3AF]">{s.num}</p>
                    <h3
                      className={`text-sm font-semibold mt-0.5 ${
                        s.done ? 'text-[#6B7280] line-through' : 'text-[#111827]'
                      }`}
                    >
                      {s.title}
                    </h3>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">{s.description}</p>
                  </div>

                  {isCurrent && (
                    <div className="mt-4">
                      <span className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium">
                        Start <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Collapsible HOW NEQTRA AI WORKS */}
          {showHowItWorks && (
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280] mb-3.5">
                How Neqtra AI works
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <Mail className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">1</span>A lead replies
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      Your sequencer (Smartlead, Instantly, Gmail and others) passes every reply to
                      Neqtra AI.
                    </p>
                    <Link
                      to="/app/integrations"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Connected tools <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <MessageSquare className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">2</span>Your agent drafts an answer
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      It reads the thread, your company context and your calendar, sorts the lead,
                      and writes the reply.
                    </p>
                    <Link
                      to="/app/agents"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Your agents <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <Send className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">3</span>You approve, or it sends
                      itself
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      Manual agents wait for your OK; auto-send agents reply straight away.
                      Anything unusual is escalated to you.
                    </p>
                    <Link
                      to="/app/inbox"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Unified Inbox <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ==================== RESULTS SECTION (EMPTY PREVIEW vs LIVE METRICS) ==================== */}
      {isError && (
        <Card className="p-6 border-[#FECACA] bg-[#FEF2F2]">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-[#DC2626]" />
              <div>
                <p className="text-sm font-semibold text-[#991B1B]">
                  Failed to load dashboard metrics
                </p>
                <p className="text-xs text-[#B91C1C] mt-0.5">
                  {error instanceof Error ? error.message : 'Unable to reach API server'}
                </p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      {isEmptyWorkspace ? (
        <section
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
          style={GRID_BG_STYLE}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Left: Sample Waffle Matrix */}
            <div className="lg:col-span-6 space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280]">
                  Your results
                </p>
                <h2 className="text-lg sm:text-xl font-display font-bold text-[#111827] mt-1">
                  Here&apos;s what you&apos;ll see once leads reply
                </h2>
                <p className="text-xs text-[#6B7280] mt-1">
                  Nothing to count yet. As soon as your first lead replies, this fills in on its
                  own.
                </p>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-20 gap-1 max-w-md" style={{ gridTemplateColumns: 'repeat(20, minmax(0, 1fr))' }}>
                  {Array.from({ length: 80 }).map((_, idx) => {
                    const col = idx % 20;
                    if (col < 8) {
                      return (
                        <div
                          key={idx}
                          className="aspect-square rounded-[3px] bg-emerald-200/80"
                        />
                      );
                    }
                    if (col < 13) {
                      return (
                        <div
                          key={idx}
                          className="aspect-square rounded-[3px] border border-[#E5E7EB]"
                          style={HATCHED_SQUARE_STYLE}
                        />
                      );
                    }
                    return (
                      <div
                        key={idx}
                        className="aspect-square rounded-[3px] bg-rose-200/75"
                      />
                    );
                  })}
                </div>
                <p className="text-[11px] text-[#6B7280]">
                  Sample: each square will be a slice of your leads
                </p>
              </div>
            </div>

            {/* Right: 2x2 Metric Explainer Cards */}
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                  Leads
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  Every person who replies, counted once and sorted into positive, other and
                  negative, with the reason behind each.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <ArrowDownLeft className="h-3.5 w-3.5" />
                  </span>
                  Received from leads
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  All replies that came in, with out-of-office and auto-replies split out so they
                  never count as leads.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </span>
                  Sent by your agents
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  What your agents sent, automatically or after your approval, and what is waiting,
                  failed or was rejected.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <BarChart2 className="h-3.5 w-3.5" />
                  </span>
                  Leads per day
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  When your leads replied and how each day split, so you can spot good and bad
                  days.
                </p>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-[#111827]">Overview</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Live metrics calculated directly from your tenant database records.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by agent"
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#374151] focus:outline-none focus:border-[#2563EB]"
              >
                <option value="">All agents</option>
                {(agentsQuery.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Date range"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#374151] focus:outline-none focus:border-[#2563EB]"
              >
                <option value={7}>Last 7 days</option>
                <option value={14}>Last 14 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
              <Button variant="secondary" size="sm" onClick={() => refetch()}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </Button>
            </div>
          </div>

          {/* KPI Cards */}
          {isWidgetVisible('kpi_strip') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            {isLoading
              ? Array.from({ length: 6 }).map((_, idx) => (
                  <Card key={idx} className="p-4 space-y-3">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-7 w-16" />
                    <Skeleton className="h-3 w-24" />
                  </Card>
                ))
              : kpis.map((kpi) => {
                  const Icon = kpi.icon;
                  return (
                    <Card key={kpi.label} className="p-4">
                      <div className="flex items-center justify-between text-[#6B7280]">
                        <span className="text-xs font-medium">{kpi.label}</span>
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <p className="text-2xl font-display font-bold text-[#111827] mt-2 tabular-nums">
                        {kpi.value}
                      </p>
                      <p className="text-[11px] text-[#6B7280] mt-1">{kpi.sub}</p>
                    </Card>
                  );
                })}
          </div>
          )}

          {/* Reply Funnel Breakdown (Underfive-style) */}
          {isWidgetVisible('reply_funnel') && data?.intentBreakdown && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Reply Categories
                  </h3>
                  <Badge variant="success">{data.positiveRate ?? 0}% positive</Badge>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#111827]">
                    <span>Meeting request</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.positive.meetingRequest}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#111827]">
                    <span>Interested</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.positive.interested}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#111827]">
                    <span>Information request</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.positive.infoRequest}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#111827]">
                    <span>Referral</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.positive.referral}
                    </span>
                  </div>
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  Other &amp; Negative
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#374151]">
                    <span>Follow-up / OOO</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.other.followUp}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#374151]">
                    <span>Uncategorized</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.other.uncategorized}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#DC2626]">
                    <span>Not interested</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.negative.notInterested}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#DC2626]">
                    <span>Unsubscribe / Do not contact</span>
                    <span className="font-semibold tabular-nums">
                      {data.intentBreakdown.negative.unsubscribe +
                        data.intentBreakdown.negative.doNotContact}
                    </span>
                  </div>
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  Inbound &amp; Agent Delivery
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#111827]">
                    <span>Received from people</span>
                    <span className="font-semibold tabular-nums">
                      {data.receivedBreakdown?.humanReplies ?? 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#6B7280]">
                    <span>Automated / OOO</span>
                    <span className="font-semibold tabular-nums">
                      {data.receivedBreakdown?.automatedReplies ?? 0}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#F1F3F6] flex items-center justify-between text-[#059669]">
                    <span>Sent by agents</span>
                    <span className="font-semibold tabular-nums">
                      {data.sentBreakdown?.sent ?? 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#D97706]">
                    <span>Pending approval / Failed</span>
                    <span className="font-semibold tabular-nums">
                      {(data.sentBreakdown?.pending ?? 0) + (data.sentBreakdown?.failed ?? 0)}
                    </span>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* Charts + Recent Conversations */}
          {(isWidgetVisible('daily_activity_chart') || isWidgetVisible('recent_conversations')) && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {isWidgetVisible('daily_activity_chart') && (
            <Card className="lg:col-span-2 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">Activity Trend</h2>
                  <p className="text-xs text-[#6B7280]">
                    Daily leads captured, AI replies sent, and meetings booked
                  </p>
                </div>
              </div>

              {isLoading ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data?.dailyActivity ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                        tickFormatter={(v: string) => v.slice(5)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                        axisLine={false}
                        tickLine={false}
                        width={32}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E5E7EB',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="leads"
                        name="Leads"
                        stroke="#111827"
                        fill="#111827"
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="aiReplies"
                        name="AI Replies"
                        stroke="#2563EB"
                        fill="#2563EB"
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
            )}

            {isWidgetVisible('recent_conversations') && (
            <Card className="p-5 flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">Recent Conversations</h2>
                  <p className="text-xs text-[#6B7280]">Latest tenant inbox activity</p>
                </div>
                <Link
                  to="/app/inbox"
                  className="text-xs font-medium text-[#2563EB] hover:underline flex items-center gap-0.5"
                >
                  Inbox <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>

              {isLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : !data?.recentConversations.length ? (
                <EmptyState
                  icon={<Inbox className="h-5 w-5" />}
                  title="No conversations yet"
                  description="Once channels are connected or leads reply, conversations will appear here in real time."
                  action={
                    <Link to="/app/integrations">
                      <Button variant="secondary" size="sm">
                        Connect Channels
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-[#E5E7EB]">
                  {data.recentConversations.map((c) => (
                    <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#111827] truncate">
                          {c.contactName}
                        </p>
                        <p className="text-[11px] text-[#6B7280] truncate">{c.contactEmail ?? '—'}</p>
                      </div>
                      <Badge variant={c.unreadCount > 0 ? 'brand' : 'neutral'}>{c.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            )}
          </div>
          )}
        </>
      )}

      {/* ==================== BOTTOM SECTION: INBOX AGENTS ==================== */}
      {isWidgetVisible('inbox_agents_summary') && (
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-display font-bold text-[#111827]">Inbox agents</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Agents read your campaign replies and draft answers for you.
            </p>
          </div>
          {hasAgent && (
            <Link
              to="/app/agents"
              className="text-xs font-medium text-[#111827] hover:underline inline-flex items-center gap-1"
            >
              Manage all <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(agentsQuery.data ?? []).slice(0, 5).map((agent) => (
            <Link key={agent.id} to={`/app/agents/${agent.id}/edit`} className="block">
              <Card className="p-5 h-full flex flex-col justify-between gap-3 hover:border-[#D1D5DB] transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#111827]">{agent.name}</h3>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      {agent.type.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <Badge
                    variant={
                      agent.status === 'ACTIVE'
                        ? 'success'
                        : agent.status === 'TESTING'
                          ? 'brand'
                          : 'neutral'
                    }
                  >
                    {agent.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-[#F1F3F6] text-[11px] text-[#6B7280]">
                  <span>{agent.executionMode.replace(/_/g, ' ')}</span>
                  <span className="font-medium text-[#111827] inline-flex items-center gap-1">
                    Configure <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </Card>
            </Link>
          ))}

          {/* Add First / New Agent Dashed Card */}
          <button
            type="button"
            onClick={() => navigate('/app/agents/new')}
            className="rounded-2xl border border-dashed border-[#D1D5DB] bg-white hover:border-[#9CA3AF] hover:bg-[#FAFAFB] px-6 py-10 text-center flex flex-col items-center justify-center transition-colors min-h-[180px]"
          >
            <div className="h-10 w-10 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#374151] mb-3">
              <Plus className="h-4 w-4" />
            </div>
            <p className="text-sm font-semibold text-[#111827]">
              {hasAgent ? 'Add another agent' : 'Add your first agent'}
            </p>
            <p className="text-xs text-[#6B7280] mt-1 max-w-[240px] leading-relaxed">
              Pick where it works, connect your tool, and it starts drafting replies for you.
            </p>
          </button>
        </div>
      </section>
      )}
    </div>
  );
}
