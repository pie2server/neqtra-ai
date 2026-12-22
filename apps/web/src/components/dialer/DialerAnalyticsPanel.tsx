import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, BarChart3, Bot, DollarSign, Phone, UserCheck } from 'lucide-react';
import { api } from '../../lib/api';
import { Badge, Card, EmptyState, Skeleton } from '../ui/Primitives';

interface DialerAnalyticsDTO {
  windowDays: number;
  since: string;
  totals: {
    totalCalls: number;
    incomingCalls: number;
    outgoingCalls: number;
    connectedCalls: number;
    failedCalls: number;
    missedCalls: number;
    answerRatePct: number;
    avgCallDurationSec: number;
    totalCallMinutes: number;
    billableMinutes: number;
    interestedLeads: number;
    qualifiedLeads: number;
    meetingsBooked: number;
    callToMeetingConversionPct: number;
    totalCustomerChargeMicros: number;
    costPerConnectedCallMicros: number;
    costPerBookedMeetingMicros: number;
  };
  humanVsAi: {
    human: BucketDTO;
    ai: BucketDTO;
  };
  sdrPerformance: Array<{
    userId: string;
    name: string;
    totalCalls: number;
    connectedCalls: number;
    meetingsBooked: number;
    totalMinutes: number;
  }>;
  aiAgentPerformance: Array<{
    voiceAgentId: string;
    name: string;
    totalCalls: number;
    connectedCalls: number;
    meetingsBooked: number;
    totalMinutes: number;
  }>;
  providerFailures: Array<{ providerName: string; failedCalls: number }>;
  voiceLatency: { avgTranscriptLatencyMs: number | null; sampleCount: number };
}

interface BucketDTO {
  totalCalls: number;
  connectedCalls: number;
  failedCalls: number;
  meetingsBooked: number;
  totalMinutes: number;
  answerRatePct: number;
  costMicros: number;
}

function formatUsdFromMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4).replace(/\.?0+$/, '') || '0'}`;
}

export function DialerAnalyticsPanel({ workspaceId }: { workspaceId: string | null }) {
  const [days, setDays] = useState<7 | 30 | 90>(30);

  const query = useQuery({
    queryKey: ['dialer-analytics', workspaceId, days],
    queryFn: () => api.get<DialerAnalyticsDTO>(`/dialer/analytics?days=${days}`),
    enabled: Boolean(workspaceId),
  });

  if (query.isLoading) {
    return (
      <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
        <Skeleton className="h-44 w-full" />
      </Card>
    );
  }

  const data = query.data;
  if (!data || data.totals.totalCalls === 0) {
    return (
      <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#111827]">Smart Dialer Analytics</h2>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as 7 | 30 | 90)}
            className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No persisted call metrics yet"
          description="Analytics are calculated strictly from real CallSession records. Once calls are placed or completed, answer rates, Human vs AI performance, billable minutes, and costs appear here."
        />
      </Card>
    );
  }

  const t = data.totals;
  const kpis = [
    { label: 'Total Calls', value: t.totalCalls.toLocaleString(), sub: `${t.outgoingCalls} out · ${t.incomingCalls} in` },
    { label: 'Answer Rate', value: `${t.answerRatePct}%`, sub: `${t.connectedCalls} connected · ${t.missedCalls} missed` },
    { label: 'Total Minutes', value: `${t.totalCallMinutes}m`, sub: `Billable: ${t.billableMinutes}m` },
    { label: 'Meetings Booked', value: t.meetingsBooked.toLocaleString(), sub: `${t.callToMeetingConversionPct}% of connected` },
    { label: 'Qualified / Interested', value: `${t.qualifiedLeads} / ${t.interestedLeads}`, sub: `Avg dur: ${t.avgCallDurationSec}s` },
    {
      label: 'Reconciled Charges',
      value: formatUsdFromMicros(t.totalCustomerChargeMicros),
      sub: `Per connected: ${formatUsdFromMicros(t.costPerConnectedCallMicros)}`,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">Smart Dialer Analytics</h2>
          <p className="text-xs text-[#6B7280]">Persisted Human vs AI call metrics (last {days} days)</p>
        </div>
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value) as 7 | 30 | 90)}
          className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map((k) => (
          <Card key={k.label} className="p-3.5 rounded-xl border-[#E5E7EB]">
            <span className="block text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
              {k.label}
            </span>
            <span className="block mt-1 text-lg font-bold text-[#111827] tabular-nums">{k.value}</span>
            <span className="block text-[11px] text-[#6B7280] mt-0.5">{k.sub}</span>
          </Card>
        ))}
      </div>

      {/* Human vs AI Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          { label: 'Human Calling (Manual / Click / Power)', icon: Phone, bucket: data.humanVsAi.human, badge: 'neutral' as const },
          { label: 'AI Voice Calling (Dograh)', icon: Bot, bucket: data.humanVsAi.ai, badge: 'brand' as const },
        ].map(({ label, icon: Icon, bucket, badge }) => (
          <Card key={label} className="p-4 rounded-xl border-[#E5E7EB] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                <Icon className="h-4 w-4 text-[#059669]" />
                <span>{label}</span>
              </div>
              <Badge variant={badge}>{bucket.totalCalls} calls</Badge>
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div>
                <span className="text-[10px] text-[#6B7280] block uppercase">Answer</span>
                <span className="font-semibold text-[#111827] tabular-nums">{bucket.answerRatePct}%</span>
              </div>
              <div>
                <span className="text-[10px] text-[#6B7280] block uppercase">Minutes</span>
                <span className="font-semibold text-[#111827] tabular-nums">{bucket.totalMinutes}m</span>
              </div>
              <div>
                <span className="text-[10px] text-[#6B7280] block uppercase">Meetings</span>
                <span className="font-semibold text-[#111827] tabular-nums">{bucket.meetingsBooked}</span>
              </div>
              <div>
                <span className="text-[10px] text-[#6B7280] block uppercase">Cost</span>
                <span className="font-semibold text-[#111827] tabular-nums">
                  {formatUsdFromMicros(bucket.costMicros)}
                </span>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Cost, Provider Failures & Voice Latency */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="p-4 rounded-xl border-[#E5E7EB] space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
            <DollarSign className="h-3.5 w-3.5 text-[#059669]" />
            <span>Unit Economics</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#6B7280]">Cost / connected call</span>
            <span className="font-medium tabular-nums">{formatUsdFromMicros(t.costPerConnectedCallMicros)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#6B7280]">Cost / booked meeting</span>
            <span className="font-medium tabular-nums">{formatUsdFromMicros(t.costPerBookedMeetingMicros)}</span>
          </div>
        </Card>

        <Card className="p-4 rounded-xl border-[#E5E7EB] space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
            <Activity className="h-3.5 w-3.5 text-[#059669]" />
            <span>Transcription Latency</span>
          </div>
          <p className="text-lg font-bold text-[#111827] tabular-nums">
            {data.voiceLatency.avgTranscriptLatencyMs !== null
              ? `${data.voiceLatency.avgTranscriptLatencyMs} ms`
              : 'No samples'}
          </p>
          <p className="text-[11px] text-[#6B7280]">{data.voiceLatency.sampleCount} persisted transcript(s)</p>
        </Card>

        <Card className="p-4 rounded-xl border-[#E5E7EB] space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
            <span>Provider Failures</span>
          </div>
          {data.providerFailures.length === 0 ? (
            <p className="text-[#6B7280]">0 failed calls in this period.</p>
          ) : (
            <ul className="space-y-1">
              {data.providerFailures.map((pf) => (
                <li key={pf.providerName} className="flex justify-between">
                  <span className="text-[#374151]">{pf.providerName}</span>
                  <Badge variant="danger">{pf.failedCalls}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* SDR & AI Agent Leaderboards */}
      {(data.sdrPerformance.length > 0 || data.aiAgentPerformance.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.sdrPerformance.length > 0 && (
            <Card className="p-4 rounded-xl border-[#E5E7EB] space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
                <UserCheck className="h-3.5 w-3.5 text-[#059669]" />
                <span>SDR Performance</span>
              </div>
              <table className="w-full text-left">
                <thead className="text-[10.5px] uppercase text-[#6B7280] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="py-1.5">SDR</th>
                    <th className="py-1.5 text-right">Calls</th>
                    <th className="py-1.5 text-right">Connected</th>
                    <th className="py-1.5 text-right">Meetings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {data.sdrPerformance.map((s) => (
                    <tr key={s.userId}>
                      <td className="py-1.5 text-[#111827] font-medium">{s.name}</td>
                      <td className="py-1.5 text-right tabular-nums">{s.totalCalls}</td>
                      <td className="py-1.5 text-right tabular-nums">{s.connectedCalls}</td>
                      <td className="py-1.5 text-right tabular-nums">{s.meetingsBooked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {data.aiAgentPerformance.length > 0 && (
            <Card className="p-4 rounded-xl border-[#E5E7EB] space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
                <Bot className="h-3.5 w-3.5 text-[#059669]" />
                <span>AI Voice Agent Performance</span>
              </div>
              <table className="w-full text-left">
                <thead className="text-[10.5px] uppercase text-[#6B7280] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="py-1.5">Agent</th>
                    <th className="py-1.5 text-right">Calls</th>
                    <th className="py-1.5 text-right">Connected</th>
                    <th className="py-1.5 text-right">Meetings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {data.aiAgentPerformance.map((a) => (
                    <tr key={a.voiceAgentId}>
                      <td className="py-1.5 text-[#111827] font-medium">{a.name}</td>
                      <td className="py-1.5 text-right tabular-nums">{a.totalCalls}</td>
                      <td className="py-1.5 text-right tabular-nums">{a.connectedCalls}</td>
                      <td className="py-1.5 text-right tabular-nums">{a.meetingsBooked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
