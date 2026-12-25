import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Inbox,
  CalendarCheck,
  Clock,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  ArrowUpRight,
  ArrowRight,
  Check,
  X,
  Plus,
  Mail,
  MessageSquare,
  Sparkles,
  ShieldAlert,
  Headset,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
} from 'lucide-react';
import { api } from '../../lib/api';
import { DEFAULT_DAYS, useDashboardMetrics, useSetupProgress } from '../../hooks/useDashboard';
import type { DashboardMetricsDTO } from '@neqtra/types';
import { useAuthStore } from '../../store/auth';
import { useAppRuntime } from '../../hooks/useAppRuntime';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import {
  CorbelCount,
  CorbelDonut,
  CorbelGauge,
  CorbelHatchedBarChart,
  CorbelSegmented,
} from '../../components/charts/CorbelCharts';
import { useCorbelPalette } from '../../styles/corbel-shell-theme';

const STEP_ICONS = { receptionist: Headset, number: Phone, call: PhoneIncoming, check: MessageSquare };
const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const readable = (value: string) => {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (24 * 60))}d ago`;
}

const GRID_BG_STYLE = {
  backgroundImage:
    'linear-gradient(to right, rgba(17,24,39,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,24,39,0.03) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

/** Interactive donut + message outcome summary built from real DashboardMetricsDTO. */
function CorbelReplyBreakdown({ data }: { data: DashboardMetricsDTO }) {
  const { intentBreakdown, receivedBreakdown, sentBreakdown } = data;
  if (!intentBreakdown) return null;
  const { positive, other, negative } = intentBreakdown;

  const positiveTotal =
    positive.meetingRequest + positive.interested + positive.infoRequest + positive.referral;
  const otherTotal = other.followUp + other.uncategorized;
  const negativeTotal = negative.notInterested + negative.unsubscribe + negative.doNotContact;

  const donutParts = [
    { label: 'Positive replies', value: positiveTotal, colorVar: 'var(--cb-c2)' },
    { label: 'Follow-up / unsorted', value: otherTotal, colorVar: 'var(--cb-c4)' },
    { label: 'Not interested / opt-out', value: negativeTotal, colorVar: 'var(--cb-c3)' },
  ];

  const messageRows: Array<[string, number]> = [
    ['Received from leads', receivedBreakdown?.humanReplies ?? 0],
    ['Sent by agents', sentBreakdown?.sent ?? 0],
    ['Waiting for approval', sentBreakdown?.pending ?? 0],
    ['Could not be sent', sentBreakdown?.failed ?? 0],
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="cb-pane p-5 lg:col-span-5 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Reply sentiment</h2>
            <p className="text-[11.5px] text-[var(--cb-faint)]">Classified from real customer replies</p>
          </div>
          <span
            className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{ background: 'var(--cb-primary-soft)', color: 'var(--cb-primary-ink)' }}
          >
            {data.positiveRate ?? 0}% positive
          </span>
        </div>
        <CorbelDonut parts={donutParts} emptyLabel="No classified replies yet" />
      </div>

      <div className="cb-pane p-5 lg:col-span-4 space-y-3">
        <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Good &amp; other replies</h2>
        <dl className="space-y-2 text-xs">
          {[
            ['Want a meeting', positive.meetingRequest],
            ['Interested', positive.interested],
            ['Asked for information', positive.infoRequest],
            ['Partners & customers', positive.referral],
            ['Later / out of office', other.followUp],
            ['Unsubscribe / complaint', negative.unsubscribe + negative.doNotContact],
          ].map(([label, value]) => (
            <div key={String(label)} className="flex items-center justify-between gap-3 py-0.5">
              <dt className="text-[var(--cb-muted)]">{label}</dt>
              <dd className="font-semibold text-[var(--cb-text)] tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="cb-pane p-5 lg:col-span-3 space-y-3">
        <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Messages</h2>
        <dl className="space-y-2.5 text-xs">
          {messageRows.map(([label, value]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
              style={{ background: 'var(--cb-well)' }}
            >
              <dt className="text-[var(--cb-muted)]">{label}</dt>
              <dd className="font-bold text-[var(--cb-text)] tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const navigate = useNavigate();
  const { activeOrgId, activeWorkspaceId, setActiveWorkspace } = useAuthStore();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [palette] = useCorbelPalette();
  const [showHowItWorks, setShowHowItWorks] = useState(true);

  // Dismissal is remembered per workspace, so it is looked up again when the workspace changes
  const dismissKey = `neqtra_dashboard_setup_dismissed_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  let setupDismissed = dismissedKey === dismissKey;
  try {
    setupDismissed ||= localStorage.getItem(dismissKey) === '1';
  } catch {
    // ignore storage errors
  }

  const { data, isLoading, isError, error, refetch, isFetching } = useDashboardMetrics(days);
  const setup = useSetupProgress();

  // The email and sales sections only matter to a workspace that uses them
  const usesReplies = Boolean(data && data.totalLeads + data.repliesDrafted > 0);
  const tenantReady = Boolean(activeOrgId && activeWorkspaceId) && usesReplies;
  const slaQuery = useQuery({
    queryKey: ['overview-sla', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{ totalAlerts: number; criticalCount: number; breachedCount: number }>(
        '/conversations/sla-alerts?minutes=15'
      ),
    enabled: tenantReady,
    staleTime: 60_000,
  });
  const stalledQuery = useQuery({
    queryKey: ['overview-stalled', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<{ count: number }>('/conversations/stalled?days=3'),
    enabled: tenantReady,
    staleTime: 60_000,
  });
  const mailboxPoolQuery = useQuery({
    queryKey: ['overview-mailbox-pool', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        totalMailboxes: number;
        totalDailyCapacity: number;
        totalRemainingToday: number;
        mailboxes: Array<{ healthStatus: string }>;
      }>('/workflows/outbound/mailbox-pool'),
    enabled: tenantReady,
    staleTime: 60_000,
  });
  const pipelinesQuery = useQuery({
    queryKey: ['overview-pipelines', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<Array<{ atRiskCount?: number; staleCount?: number }>>('/pipelines'),
    enabled: tenantReady,
    staleTime: 60_000,
  });
  const roiQuery = useQuery({
    queryKey: ['overview-roi', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        aiInfluencedPipelineCents: number;
        costPerBookedMeetingUsd: number | null;
        totalSpendUsd: number;
        meetingsBooked: number;
      }>('/analytics/roi-attribution'),
    enabled: tenantReady,
    staleTime: 60_000,
  });

  const dealsNeedingAttention = (pipelinesQuery.data ?? []).reduce(
    (sum, p) => sum + (p.atRiskCount ?? 0) + (p.staleCount ?? 0),
    0
  );
  const pausedBounceMailboxes = (mailboxPoolQuery.data?.mailboxes ?? []).filter(
    (m) => m.healthStatus === 'PAUSED_BOUNCE'
  ).length;
  const { data: runtime } = useAppRuntime();
  const dashboard = runtime?.effectiveExperience?.appExperience.dashboard;
  const shows = (key: string) => dashboard?.widgets.find((w) => w.key === key)?.visible !== false;
  const agentsQuery = setup.agents;
  const hasAgent = Boolean(agentsQuery.data?.length);

  const setupSteps = setup.steps.map((step, i) => ({
    ...step,
    num: `0${i + 1}`,
    icon: STEP_ICONS[step.id as keyof typeof STEP_ICONS],
  }));
  const completedSteps = setup.completed;
  const nextStep = setupSteps.find((s) => !s.done);
  const showSetupHero =
    shows('setup_hero') && setup.ready && !setupDismissed && completedSteps < setupSteps.length;

  const refreshAll = () => {
    void refetch();
    void agentsQuery.refetch();
  };

  const openConversation = (c: { id: string; workspaceId: string }) => {
    if (activeWorkspaceId !== c.workspaceId) setActiveWorkspace(c.workspaceId);
    navigate(`/app/inbox?conversation=${c.id}`);
  };

  const isEmptyWorkspace =
    !isLoading &&
    !isError &&
    data !== undefined &&
    data.callsAnswered === 0 &&
    data.totalLeads === 0 &&
    data.totalConversations === 0;

  const handleDismissSetup = () => {
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // ignore storage errors
    }
    setDismissedKey(dismissKey);
  };

  const activityData = useMemo(
    () =>
      (data?.dailyActivity ?? []).map((d) => ({
        label: d.date.slice(5),
        fullLabel: d.date,
        primary: d.leads + d.aiReplies + d.meetings,
        leads: d.leads,
        aiReplies: d.aiReplies,
        meetings: d.meetings,
      })),
    [data?.dailyActivity]
  );

  // Transparent health score derived strictly from real workspace metrics
  const workspaceHealthScore = useMemo(() => {
    if (!data) return 0;
    const pos = Math.min(40, (data.positiveRate ?? 0) * 0.6);
    const conv = Math.min(30, (data.conversionRate ?? 0) * 1.5);
    const activeBonus = data.activeAgents > 0 ? 20 : 5;
    const replyBonus = data.aiRepliesSent > 0 ? 10 : 0;
    return Math.min(100, Math.round(pos + conv + activeBonus + replyBonus));
  }, [data]);

  
  return (
    <div data-palette={palette} className="cb-scope space-y-5 pb-4">
      {/* ==================== SETUP HERO BANNER (NEW USERS) ==================== */}
      {showSetupHero && (
        <section className="cb-pane p-5 sm:p-6 space-y-5" style={GRID_BG_STYLE}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[var(--cb-faint)]">
                Setup
              </p>
              <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--cb-text)] mt-1">
                {dashboard?.setupHeroTitle || 'Get your calls answered'}
              </h1>
              <p className="text-xs text-[var(--cb-muted)] mt-1 flex flex-wrap items-center gap-2">
                <span>
                  Next: {nextStep ? nextStep.title.toLowerCase() : 'all steps completed'}
                </span>
                <span className="opacity-40">·</span>
                <button
                  type="button"
                  onClick={() => setShowHowItWorks((v) => !v)}
                  className="font-semibold text-[var(--cb-text)] hover:underline"
                >
                  {showHowItWorks ? 'Hide how it works' : 'Show how it works'}
                </button>
              </p>
            </div>

            <div className="flex items-start gap-3 shrink-0">
              <div className="text-right">
                <p className="text-2xl sm:text-3xl font-display font-bold text-[var(--cb-text)] leading-none tabular-nums">
                  {completedSteps}
                  <span className="opacity-40 font-normal">/{setupSteps.length}</span>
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
                              ? 'border border-strong bg-surface'
                              : 'bg-black/15'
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
                className="p-1 rounded-full text-[var(--cb-faint)] hover:text-[var(--cb-text)] hover:bg-black/5 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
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
                  className={`rounded-[18px] p-4 transition-all cursor-pointer flex flex-col justify-between ${
                    isCurrent
                      ? 'bg-surface border border-[var(--cb-line-2)] shadow-[0_8px_24px_rgba(20,40,56,0.08)]'
                      : 'bg-surface/60 border border-transparent hover:bg-surface hover:border-[var(--cb-line)]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div
                        className={`h-9 w-9 rounded-xl flex items-center justify-center ${
                          s.done
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : isCurrent
                              ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]'
                              : 'bg-surface text-[var(--cb-muted)] border border-[var(--cb-line)]'
                        }`}
                      >
                        {s.done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </div>
                    </div>
                    <p className="text-[11px] font-mono text-[var(--cb-faint)]">{s.num}</p>
                    <h3
                      className={`text-sm font-semibold mt-0.5 ${
                        s.done ? 'text-[var(--cb-faint)] line-through' : 'text-[var(--cb-text)]'
                      }`}
                    >
                      {s.title}
                    </h3>
                    <p className="text-xs text-[var(--cb-muted)] mt-1 leading-relaxed">
                      {s.description}
                    </p>
                  </div>

                  {isCurrent && (
                    <div className="mt-4">
                      <span className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[var(--cb-pill)] text-[var(--cb-on-pill)] text-xs font-semibold">
                        Start <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {showHowItWorks && (
            <div className="rounded-[18px] border border-[var(--cb-line)] bg-surface/85 p-4 sm:p-5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[var(--cb-faint)] mb-3.5">
                How Neqtra AI works
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {[
                  { icon: PhoneIncoming, title: 'A customer calls', text: 'Your receptionist picks up day and night, and says that it is an AI and that the call is recorded.' },
                  { icon: MessageSquare, title: 'It answers or takes a message', text: 'It uses only what you told it about your business. It never guesses prices or promises a booking.' },
                  { icon: AlertTriangle, title: 'You get the summary', text: 'Every call has a summary and everything that was said. Urgent calls are marked, so you can call back first.' },
                ].map(({ icon: Icon, title, text }, i) => (
                  <div key={title} className="flex items-start gap-3">
                    <div className="h-8 w-8 rounded-lg border border-[var(--cb-line)] bg-surface flex items-center justify-center text-[var(--cb-text)] shrink-0">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[var(--cb-text)]">
                        <span className="opacity-40 mr-1.5">{i + 1}</span>
                        {title}
                      </p>
                      <p className="text-xs text-[var(--cb-muted)] mt-1 leading-relaxed">{text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ==================== ERROR STATE ==================== */}
      {isError && (
        <Card className="p-6 border-red-200 bg-red-50">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-red-600" />
              <div>
                <p className="text-sm font-semibold text-red-800">
                  Failed to load dashboard metrics
                </p>
                <p className="text-xs text-red-700 mt-0.5">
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

      {/* ==================== EMPTY WORKSPACE vs LIVE CORBEL DASHBOARD ==================== */}
      {isError && !data ? null : isEmptyWorkspace ? (
        <section className="cb-pane p-5 sm:p-6" style={GRID_BG_STYLE}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-[var(--cb-faint)]">
                  Your results
                </p>
                <h2 className="text-lg sm:text-xl font-display font-bold text-[var(--cb-text)] mt-1">
                  Here&apos;s what you&apos;ll see once customers call
                </h2>
                <p className="text-xs text-[var(--cb-muted)] mt-1">
                  Nothing to count yet. This fills in on its own after the first call.
                </p>
              </div>

            </div>

            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                { icon: PhoneIncoming, title: 'Calls answered', text: 'How many customers your receptionist talked to.' },
                { icon: AlertTriangle, title: 'Urgent calls', text: 'Calls that could not wait. You also get an alert.' },
                { icon: PhoneOutgoing, title: 'Callbacks requested', text: 'Customers who expect a call from your team.' },
                { icon: MessageSquare, title: 'What was said', text: 'A summary and the full conversation of every call.' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-[18px] border border-[var(--cb-line)] bg-surface/80 p-4"
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cb-text)]">
                      <span
                        className="h-6 w-6 rounded-md flex items-center justify-center"
                        style={{ background: 'var(--cb-well)' }}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      {item.title}
                    </div>
                    <p className="text-xs text-[var(--cb-muted)] mt-2 leading-relaxed">
                      {item.text}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Corbel Control Header */}
          <div data-corbel-hero="" className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-display font-bold tracking-[-0.025em] text-[var(--cb-text)]">
                Overview
              </h1>
              <p className="text-xs text-[var(--cb-muted)] mt-0.5 truncate">
                Every call your receptionist answered.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {usesReplies && <CorbelSegmented
                small
                label="Date range"
                items={[
                  { id: '7', label: '7d' },
                  { id: '14', label: '14d' },
                  { id: '30', label: '30d' },
                  { id: '90', label: '90d' },
                ]}
                value={String(days)}
                onChange={(v) => setDays(Number(v))}
              />}
              <button
                type="button"
                disabled={isFetching}
                onClick={refreshAll}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-[var(--cb-line-2)] bg-surface/85 text-xs font-semibold text-[var(--cb-text)] hover:bg-surface transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>

          {/* Top 4 Signature Corbel Pastel KPI Tiles */}
          <div
            className={`${shows('kpi_strip') ? 'grid' : 'hidden'} grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4`}
          >
            {isLoading || !data ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="cb-pane p-5 space-y-3">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-3 w-32" />
                </div>
              ))
            ) : (
              <>
                {[
                  { icon: PhoneIncoming, title: 'Calls Answered', value: data.callsAnswered, note: `${data.callsToday} today`, tone: 'cb-mint' },
                  { icon: AlertTriangle, title: 'Urgent Calls', value: data.urgentCalls, note: 'Marked by your receptionist', tone: 'cb-coral' },
                  { icon: PhoneOutgoing, title: 'Callbacks Requested', value: data.callbacksRequested, note: 'Asked for a call back', tone: 'cb-lemon' },
                ].map(({ icon: Icon, title, value, note, tone }, i) => (
                  <motion.article
                    key={title}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.55, ease: EXPO, delay: 0.04 + i * 0.06 }}
                    whileHover={{ y: -3 }}
                    className={`cb-tile ${tone} p-5 flex flex-col justify-between gap-3`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold opacity-80">
                      <Icon className="h-3.5 w-3.5" /> {title}
                    </span>
                    <div>
                      <p className="text-[30px] font-bold leading-none tracking-[-0.03em]">
                        <CorbelCount value={value} />
                      </p>
                      <p className="text-[12px] mt-1.5 opacity-75">{note}</p>
                    </div>
                    <Link
                      to="/app/receptionist"
                      className="text-[12px] font-semibold border-t border-dashed border-[var(--cb-line-2)] pt-2.5 inline-flex items-center gap-1 opacity-85 hover:opacity-100"
                    >
                      See calls <ArrowRight className="h-3 w-3" />
                    </Link>
                  </motion.article>
                ))}

                <motion.article
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, ease: EXPO, delay: 0.22 }}
                  whileHover={{ y: -3 }}
                  className="cb-tile cb-sky p-5 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between text-xs font-semibold opacity-80">
                    <span className="flex items-center gap-1.5">
                      <Inbox className="h-3.5 w-3.5" /> Conversations
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[30px] font-bold leading-none tracking-[-0.03em]">
                        <CorbelCount value={data.totalConversations} />
                      </p>
                      <p className="text-[12px] mt-1.5 opacity-75">
                        {data.unreadConversations} unread in inbox
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/app/inbox?folder=all"
                    className="text-[12px] font-semibold border-t border-dashed border-[var(--cb-line-2)] pt-2.5 inline-flex items-center gap-1 opacity-85 hover:opacity-100"
                  >
                    Open inbox <ArrowRight className="h-3 w-3" />
                  </Link>
                </motion.article>
              </>
            )}
          </div>

          {/* Compact Secondary KPI Strip (preserves Awaiting Approval & Qualified Leads) */}
          {usesReplies && shows('kpi_strip') && data && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Link
                to="/app/agents?tab=approvals"
                className="cb-pane px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface/90 transition-colors"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                  <span
                    className="h-8 w-8 rounded-xl flex items-center justify-center"
                    style={{ background: 'var(--cb-well)' }}
                  >
                    <Clock className="h-4 w-4 text-[var(--cb-primary)]" />
                  </span>
                  Awaiting Approval
                </span>
                <span className="text-lg font-bold tabular-nums text-[var(--cb-text)]">
                  {data.repliesAwaitingApproval}
                </span>
              </Link>
              <Link
                to="/app/pipeline"
                className="cb-pane px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface/90 transition-colors"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                  <span
                    className="h-8 w-8 rounded-xl flex items-center justify-center"
                    style={{ background: 'var(--cb-well)' }}
                  >
                    <CalendarCheck className="h-4 w-4 text-[var(--cb-primary)]" />
                  </span>
                  Qualified Leads
                </span>
                <span className="text-lg font-bold tabular-nums text-[var(--cb-text)]">
                  {data.qualifiedLeads}
                </span>
              </Link>
            </div>
          )}

          {usesReplies && (<>
          {/* Live Command Center Action Strip (SLA, Ghosted Leads, At-Risk Deals, Mailbox Pool) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Link
              to="/app/inbox"
              className={`cb-pane px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                (slaQuery.data?.criticalCount ?? 0) + (slaQuery.data?.breachedCount ?? 0) > 0
                  ? 'border-rose-300 bg-rose-50/70 hover:bg-rose-50'
                  : 'hover:bg-surface/90'
              }`}
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                <span className="h-8 w-8 rounded-xl flex items-center justify-center bg-rose-100/80 text-rose-600 shrink-0">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <span>
                  <span className="block">Speed-to-Lead SLA</span>
                  <span className="block text-[10.5px] font-normal text-[var(--cb-muted)]">
                    {(slaQuery.data?.criticalCount ?? 0) > 0
                      ? `${slaQuery.data?.criticalCount} hot critical`
                      : '15m response target'}
                  </span>
                </span>
              </span>
              <span className="text-lg font-bold tabular-nums text-[var(--cb-text)]">
                {slaQuery.data?.totalAlerts ?? 0}
              </span>
            </Link>

            <Link
              to="/app/inbox"
              className="cb-pane px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface/90 transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                <span className="h-8 w-8 rounded-xl flex items-center justify-center bg-amber-100/80 text-amber-700 shrink-0">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span>
                  <span className="block">Ghosted Leads</span>
                  <span className="block text-[10.5px] font-normal text-[var(--cb-muted)]">
                    Ready for Smart Bump
                  </span>
                </span>
              </span>
              <span className="text-lg font-bold tabular-nums text-[var(--cb-text)]">
                {stalledQuery.data?.count ?? 0}
              </span>
            </Link>

            <Link
              to="/app/pipeline"
              className="cb-pane px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface/90 transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                <span className="h-8 w-8 rounded-xl flex items-center justify-center bg-orange-100/80 text-orange-700 shrink-0">
                  <ShieldAlert className="h-4 w-4" />
                </span>
                <span>
                  <span className="block">Deals At Risk / Stale</span>
                  <span className="block text-[10.5px] font-normal text-[var(--cb-muted)]">
                    Pipeline health monitor
                  </span>
                </span>
              </span>
              <span className="text-lg font-bold tabular-nums text-[var(--cb-text)]">
                {dealsNeedingAttention}
              </span>
            </Link>

            <Link
              to="/app/mailboxes"
              className={`cb-pane px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                pausedBounceMailboxes > 0
                  ? 'border-rose-300 bg-rose-50/70 hover:bg-rose-50'
                  : 'hover:bg-surface/90'
              }`}
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[var(--cb-text)]">
                <span className="h-8 w-8 rounded-xl flex items-center justify-center bg-emerald-100/80 text-emerald-700 shrink-0">
                  <Mail className="h-4 w-4" />
                </span>
                <span>
                  <span className="block">Outbound Capacity</span>
                  <span className="block text-[10.5px] font-normal text-[var(--cb-muted)]">
                    {pausedBounceMailboxes > 0
                      ? `${pausedBounceMailboxes} paused by bounce guard`
                      : `${mailboxPoolQuery.data?.totalMailboxes ?? 0} mailboxes rotating`}
                  </span>
                </span>
              </span>
              <span className="text-sm font-bold tabular-nums text-[var(--cb-text)]">
                {mailboxPoolQuery.data
                  ? `${mailboxPoolQuery.data.totalRemainingToday}/${mailboxPoolQuery.data.totalDailyCapacity}`
                  : '—'}
              </span>
            </Link>
          </div>

          {/* AI ROI Pulse Strip */}
          {roiQuery.data && (
            <div className="cb-pane px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <p className="text-[10.5px] uppercase tracking-wider font-semibold text-[var(--cb-faint)]">
                    AI-Influenced Pipeline
                  </p>
                  <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                    ${(roiQuery.data.aiInfluencedPipelineCents / 100).toLocaleString()}
                  </p>
                </div>
                <div className="h-7 w-px bg-[var(--cb-line)] hidden sm:block" />
                <div>
                  <p className="text-[10.5px] uppercase tracking-wider font-semibold text-[var(--cb-faint)]">
                    Cost / Booked Meeting
                  </p>
                  <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                    {roiQuery.data.costPerBookedMeetingUsd !== null
                      ? `$${roiQuery.data.costPerBookedMeetingUsd.toFixed(2)}`
                      : '—'}
                  </p>
                </div>
                <div className="h-7 w-px bg-[var(--cb-line)] hidden sm:block" />
                <div>
                  <p className="text-[10.5px] uppercase tracking-wider font-semibold text-[var(--cb-faint)]">
                    Total AI + Voice Spend
                  </p>
                  <p className="text-base font-bold tabular-nums text-[var(--cb-text)]">
                    ${roiQuery.data.totalSpendUsd.toFixed(2)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  to="/app/analytics"
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--cb-pill)] px-3 py-1.5 text-xs font-semibold text-[var(--cb-on-pill)] hover:opacity-90 transition-opacity"
                >
                  AI ROI &amp; Agency Rollup <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}

          {/* Hero Chart Row: Deep Ocean Gauge + Hatched Daily Activity Bar Chart */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <motion.section
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: EXPO, delay: 0.14 }}
              className="cb-ocean xl:col-span-4 p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <h2 className="text-[15px] font-semibold">Sales performance</h2>
                <p className="text-[11.5px] opacity-75 mt-0.5">
                  Composite score from live reply sentiment, meetings &amp; active agents
                </p>
              </div>
              <CorbelGauge score={workspaceHealthScore} label="Workspace sales performance" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">
                  {workspaceHealthScore >= 75
                    ? 'Strong pipeline momentum'
                    : workspaceHealthScore >= 45
                      ? 'Building steady traction'
                      : 'Ready to scale outreach'}
                </p>
                <p className="text-[12px] opacity-75">
                  {data
                    ? `${data.positiveRate ?? 0}% positive replies · ${data.meetingsBooked} meetings booked`
                    : 'Loading live metrics…'}
                </p>
              </div>
              <Link
                to="/app/pipeline"
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold underline underline-offset-4 opacity-90 hover:opacity-100 self-start"
              >
                Inspect pipeline <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </motion.section>

            <motion.section
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: EXPO, delay: 0.2 }}
              className={`${shows('daily_activity_chart') ? 'flex' : 'hidden'} cb-pane xl:col-span-8 p-5 flex-col gap-3`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">Activity Trend</h2>
                  <p className="text-xs text-[var(--cb-faint)] mt-0.5">
                    Hover or click any day to inspect leads, AI replies &amp; meetings
                  </p>
                </div>
                <span className="text-xs text-[var(--cb-faint)]">
                  Showing last {Math.min(14, activityData.length || days)} days
                </span>
              </div>
              {isLoading ? (
                <Skeleton className="h-56 w-full" />
              ) : (
                <CorbelHatchedBarChart data={activityData} />
              )}
            </motion.section>
          </div>

          {/* Reply Breakdown Donut + Messages */}
          {shows('reply_funnel') && data?.intentBreakdown && <CorbelReplyBreakdown data={data} />}

          </>)}

          {/* Recent Conversations */}
          <div className={shows('recent_conversations') ? 'cb-pane p-5' : 'hidden'}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--cb-text)]">
                  Recent Conversations
                </h2>
                <p className="text-xs text-[var(--cb-faint)]">Newest first</p>
              </div>
              <Link
                to="/app/inbox"
                className="text-xs font-semibold hover:underline flex items-center gap-0.5"
                style={{ color: 'var(--cb-primary-ink)' }}
              >
                Open Inbox <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : !data?.recentConversations.length ? (
              <EmptyState
                icon={<Inbox className="h-5 w-5" />}
                title="No conversations yet"
                description="Every caller gets a conversation here, with a summary of the call."
              />
            ) : (
              <div className="divide-y divide-[var(--cb-line)]">
                {data.recentConversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openConversation(c)}
                    className="w-full text-left py-3 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 hover:bg-surface/70 transition-colors"
                  >
                    <span className="min-w-0">
                      <span
                        className={`block text-xs text-[var(--cb-text)] truncate ${
                          c.unreadCount > 0 ? 'font-bold' : 'font-semibold'
                        }`}
                      >
                        {c.contactName}
                      </span>
                      <span className="block text-[11px] text-[var(--cb-faint)] truncate">
                        {c.contactEmail ?? c.company}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1 shrink-0">
                      <Badge variant={c.unreadCount > 0 ? 'brand' : 'neutral'}>
                        {readable(c.status)}
                      </Badge>
                      <span className="text-[10px] text-[var(--cb-faint)]">
                        {timeAgo(c.lastMessageAt)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== BOTTOM SECTION: INBOX AGENTS ==================== */}
      <section className={usesReplies && shows('inbox_agents_summary') ? 'space-y-3 pt-1' : 'hidden'}>
        <div className="flex items-start sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-[var(--cb-text)]">Inbox agents</h2>
            <p className="text-xs text-[var(--cb-muted)] mt-0.5">
              Agents read your campaign replies and draft answers for you.
            </p>
          </div>
          {hasAgent && (
            <Link
              to="/app/agents"
              className="text-xs font-semibold hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              style={{ color: 'var(--cb-primary-ink)' }}
            >
              Manage all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {(agentsQuery.data ?? []).slice(0, 5).map((agent) => (
            <Link key={agent.id} to={`/app/agents/${agent.id}/edit`} className="block">
              <div className="cb-pane p-4 sm:p-5 h-full flex flex-col justify-between gap-3 hover:bg-surface/95 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--cb-text)] truncate">
                      {agent.name}
                    </h3>
                    <p className="text-[11px] text-[var(--cb-faint)] mt-0.5">
                      {readable(agent.type)}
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
                    {readable(agent.status)}
                  </Badge>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-[var(--cb-line)] text-[11px] text-[var(--cb-faint)]">
                  <span>{readable(agent.executionMode)}</span>
                  <span
                    className="font-semibold inline-flex items-center gap-1"
                    style={{ color: 'var(--cb-primary-ink)' }}
                  >
                    Open <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </div>
            </Link>
          ))}

          {setup.canCreateAgents && (
            <button
              type="button"
              onClick={() => navigate('/app/agents/new')}
              className="rounded-[22px] border border-dashed border-[var(--cb-line-2)] bg-surface/55 hover:bg-surface/90 px-4 py-4 sm:px-6 sm:py-10 text-left sm:text-center flex flex-row sm:flex-col items-center sm:justify-center gap-3.5 sm:gap-0 transition-colors sm:min-h-[160px]"
            >
              <div
                className="h-10 w-10 rounded-full flex items-center justify-center shrink-0 sm:mb-3"
                style={{ background: 'var(--cb-primary-soft)', color: 'var(--cb-primary-ink)' }}
              >
                <Plus className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--cb-text)]">
                  {hasAgent ? 'Add another agent' : 'Add your first agent'}
                </p>
                <p className="text-xs text-[var(--cb-muted)] mt-0.5 sm:mt-1 sm:max-w-[240px] leading-relaxed">
                  Pick where it works, connect your tool, and it starts drafting replies for you.
                </p>
              </div>
            </button>
          )}
          {!setup.canCreateAgents && agentsQuery.data && !hasAgent && (
            <p className="text-xs text-[var(--cb-muted)]">No agents in this workspace yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
