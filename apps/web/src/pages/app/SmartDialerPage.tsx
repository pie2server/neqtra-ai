import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  BarChart3,
  Bot,
  CalendarClock,
  CheckCircle2,
  Download,
  Hash,
  ListChecks,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  Users,
  Workflow,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Badge, Card, EmptyState, Skeleton, Tabs } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { WebRtcSoftphone } from '../../components/dialer/WebRtcSoftphone';
import { LeadImportModal } from '../../components/dialer/LeadImportModal';
import { PowerDialerBar } from '../../components/dialer/PowerDialerBar';
import { VoiceAgentsPanel, type VoiceAgentRow } from '../../components/dialer/VoiceAgentsPanel';
import { CallDetailDrawer } from '../../components/dialer/CallDetailDrawer';
import { DialerAnalyticsPanel } from '../../components/dialer/DialerAnalyticsPanel';

type DialerTab = 'queue' | 'logs' | 'analytics' | 'numbers' | 'settings';
type QueueSubTab = 'dialer' | 'sequence';

interface DialerHealthDTO {
  asterisk: {
    connected: boolean;
    version: string | null;
    entityId: string | null;
    latencyMs: number;
    error?: string;
  };
  dograh?: {
    connected: boolean;
    version: string | null;
    edition: string | null;
    deploymentMode: string | null;
    activeCalls: number | null;
    latencyMs: number;
    baseUrl: string;
    error?: string;
  };
  events: {
    connected: boolean;
    lastEventAt: string | null;
    reconnectAttempt: number;
  };
  webrtcSignalingUrl: string;
  sipDomain: string;
}

interface DialerLeadRow {
  id: string;
  firstName: string;
  lastName: string;
  phoneE164: string;
  email: string | null;
  company: string | null;
  country: string | null;
  timezone: string;
  assignedSdrUserId: string | null;
  consentStatus: string;
  lastCallStatus: string | null;
  lastContactedAt: string | null;
  nextCallbackAt: string | null;
  queueStatus: string;
  list: { id: string; name: string } | null;
}

interface CallLogRow {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  mode: string;
  fromNumber: string;
  toNumber: string;
  providerName: string;
  status: string;
  disposition: string | null;
  dispositionNotes: string | null;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
  billableSec: number;
  finalCostMicros: number;
  recordings: Array<{ id: string; durationSec: number }>;
  transcript: { id: string; language: string } | null;
  summary?: { id: string; summaryText: string; detectedIntent: string | null } | null;
}

interface PhoneNumberRow {
  id: string;
  e164Number: string;
  friendlyName: string;
  countryCode: string;
  inboundEnabled: boolean;
  outboundEnabled: boolean;
  verifiedCallerId: boolean;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'DISABLED';
  sipTrunk: { id: string; name: string; sipHost: string; enabled: boolean } | null;
}

interface CallingPolicyDTO {
  id: string;
  callingStartHour: number;
  callingEndHour: number;
  allowedCountries: string[];
  maxConcurrentCalls: number;
  maxCallDurationSec: number;
  dailyCallLimit: number;
  recordingEnabled: boolean;
  recordingConsentNotice: boolean;
  recordingRetentionDays: number;
  aiVoiceCallingEnabled: boolean;
  outboundCallingDisabled: boolean;
  defaultCallerIdNumberId: string | null;
}

interface DncRow {
  id: string;
  phoneE164: string;
  reason: string;
  source: string;
  createdAt: string;
}

const DISPOSITIONS = [
  'INTERESTED',
  'NOT_INTERESTED',
  'QUALIFIED',
  'MEETING_BOOKED',
  'CALLBACK_REQUESTED',
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'VOICEMAIL',
  'DO_NOT_CALL',
  'EXISTING_CUSTOMER',
  'FOLLOW_UP_REQUIRED',
] as const;

function localTimeInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: tz || 'UTC',
    }).format(new Date());
  } catch {
    return 'UTC';
  }
}

export function SmartDialerPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const clickToCallNumber = searchParams.get('dial') || '';
  const clickToCallContactId = searchParams.get('contactId') || undefined;

  const [tab, setTab] = useState<DialerTab>('queue');
  const [queueSubTab, setQueueSubTab] = useState<QueueSubTab>('dialer');
  const [leadSearch, setLeadSearch] = useState('');
  const [leadPage, setLeadPage] = useState(1);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);

  const [callStatusFilter, setCallStatusFilter] = useState('ALL');
  const [callPage, setCallPage] = useState(1);
  const [selectedCallerId, setSelectedCallerId] = useState('');

  // Modals
  const [addLeadOpen, setAddLeadOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [newLead, setNewLead] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    company: '',
    timezone: 'UTC',
    listName: '',
  });

  const [addNumberOpen, setAddNumberOpen] = useState(false);
  const [newNumber, setNewNumber] = useState({
    e164Number: '',
    friendlyName: '',
    countryCode: 'US',
    inboundEnabled: true,
    outboundEnabled: true,
  });

  const [callbackLead, setCallbackLead] = useState<DialerLeadRow | null>(null);
  const [callbackAt, setCallbackAt] = useState('');
  const [callbackNotes, setCallbackNotes] = useState('');

  const [dispCall, setDispCall] = useState<CallLogRow | null>(null);
  const [dispValue, setDispValue] = useState<(typeof DISPOSITIONS)[number]>('INTERESTED');
  const [dispNotes, setDispNotes] = useState('');
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [postCallPreview, setPostCallPreview] = useState<{
    callSessionId: string;
    approvalId: string | null;
    draftText: string;
    callbackCreated: boolean;
    coachingTips: string[];
  } | null>(null);

  const cancelCallMutation = useMutation({
    mutationFn: (callId: string) => api.post(`/dialer/calls/${callId}/cancel`, {}),
    onSuccess: () => {
      pushToast({ title: 'Call stopped', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({
        title: 'Could not stop call',
        description: e instanceof ApiClientError ? e.message : 'Try again',
        variant: 'error',
      }),
  });

  const postCallFollowUpMutation = useMutation({
    mutationFn: (callId: string) =>
      api.post<{
        callSessionId: string;
        conversationId: string | null;
        approvalId: string | null;
        draftText: string;
        callbackCreated: boolean;
        coachingTips: string[];
      }>(`/dialer/calls/${callId}/post-call-followup`, {}),
    onSuccess: (res) => {
      setPostCallPreview(res);
      pushToast({
        title: res.approvalId
          ? 'Post-call follow-up queued in Pending Approvals'
          : 'Post-call follow-up draft & coaching ready',
        description: res.callbackCreated ? 'Also auto-scheduled a callback task for tomorrow.' : undefined,
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not draft post-call follow-up',
        description: err instanceof ApiClientError ? err.message : 'Please try again',
        variant: 'error',
      });
    },
  });

  const [aiCallLead, setAiCallLead] = useState<DialerLeadRow | null>(null);
  const [selectedVoiceAgentId, setSelectedVoiceAgentId] = useState('');

  const [dncPhone, setDncPhone] = useState('');
  const [dncReason, setDncReason] = useState('Customer requested Do Not Call');

  const enabled = Boolean(activeOrgId && activeWorkspaceId);

  const healthQuery = useQuery({
    queryKey: ['dialer-health', activeOrgId],
    queryFn: () => api.get<DialerHealthDTO>('/dialer/health'),
    enabled,
    refetchInterval: 30_000,
  });

  const leadsQuery = useQuery({
    queryKey: ['dialer-leads', activeWorkspaceId, queueSubTab, leadSearch, leadPage],
    queryFn: () =>
      api.getPage<DialerLeadRow>(
        `/dialer/leads?tab=${queueSubTab}&search=${encodeURIComponent(leadSearch)}&page=${leadPage}&limit=25`
      ),
    enabled: enabled && tab === 'queue',
  });

  const callsQuery = useQuery({
    queryKey: ['dialer-calls', activeWorkspaceId, callStatusFilter, callPage],
    queryFn: () =>
      api.getPage<CallLogRow>(`/dialer/calls?status=${callStatusFilter}&page=${callPage}&limit=25`),
    enabled: enabled && tab === 'logs',
  });

  const numbersQuery = useQuery({
    queryKey: ['dialer-numbers', activeWorkspaceId],
    queryFn: () => api.get<PhoneNumberRow[]>('/dialer/numbers'),
    enabled,
  });

  const settingsQuery = useQuery({
    queryKey: ['dialer-settings', activeWorkspaceId],
    queryFn: () => api.get<CallingPolicyDTO>('/dialer/settings'),
    enabled: enabled && tab === 'settings',
  });

  const dncQuery = useQuery({
    queryKey: ['dialer-dnc', activeOrgId],
    queryFn: () => api.get<DncRow[]>('/dialer/dnc'),
    enabled: enabled && tab === 'settings',
  });

  const voiceAgentsQuery = useQuery({
    queryKey: ['dialer-voice-agents', activeWorkspaceId],
    queryFn: () => api.get<VoiceAgentRow[]>('/dialer/voice-agents'),
    enabled,
  });

  const aiCallMutation = useMutation({
    mutationFn: () =>
      api.post('/dialer/ai-calls', {
        voiceAgentId: selectedVoiceAgentId,
        toNumber: aiCallLead!.phoneE164,
        callerIdNumberId: effectiveCallerId,
        dialerLeadId: aiCallLead!.id,
        leadTimezone: aiCallLead!.timezone,
      }),
    onSuccess: () => {
      pushToast({ title: 'AI Voice call initiated via Dograh', variant: 'success' });
      setAiCallLead(null);
      void qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      void qc.invalidateQueries({ queryKey: ['dialer-voice-agents'] });
    },
    onError: (e) =>
      pushToast({
        title: 'AI Voice call blocked or failed',
        description: e instanceof ApiClientError ? e.message : 'Verify policy, credits & Dograh API key',
        variant: 'error',
      }),
  });

  const activeCallerNumbers = (numbersQuery.data ?? []).filter(
    (n) => n.status === 'ACTIVE' && n.outboundEnabled
  );
  const effectiveCallerId = selectedCallerId || activeCallerNumbers[0]?.id || '';

  const addLeadMutation = useMutation({
    mutationFn: () => api.post('/dialer/leads', newLead),
    onSuccess: () => {
      pushToast({ title: 'Lead added to Smart Dialer queue', variant: 'success' });
      setAddLeadOpen(false);
      setNewLead({ firstName: '', lastName: '', phone: '', email: '', company: '', timezone: 'UTC', listName: '' });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({ title: 'Add lead failed', description: e instanceof ApiClientError ? e.message : 'Invalid input', variant: 'error' }),
  });

  const syncSequencesMutation = useMutation({
    mutationFn: () => api.post<{ synced: number; stopped: number }>('/dialer/leads/sync-sequences', {}),
    onSuccess: (res) => {
      pushToast({
        title: `Synced ${res.synced} sequence lead(s)`,
        description: res.stopped > 0 ? `${res.stopped} skipped by stop conditions (DNC / meeting booked / paused)` : undefined,
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({ title: 'Sequence sync failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const syncCrmMutation = useMutation({
    mutationFn: () => api.post<{ imported: number; skipped: number }>('/dialer/leads/sync-crm', {}),
    onSuccess: (res) => {
      pushToast({
        title: `Synced ${res.imported} CRM contact(s)`,
        description: res.skipped > 0 ? `${res.skipped} skipped (invalid phone or DNC)` : undefined,
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({ title: 'CRM sync failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const removeLeadsMutation = useMutation({
    mutationFn: (leadIds: string[]) => api.post('/dialer/leads/remove', { leadIds }),
    onSuccess: () => {
      setSelectedLeadIds([]);
      pushToast({ title: 'Removed from queue', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
  });

  const clickToCallMut = useMutation({
    mutationFn: (payload: { toNumber: string; callerIdNumberId: string; contactId?: string }) =>
      api.post('/dialer/calls', { ...payload, mode: 'CLICK_TO_CALL' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      pushToast({ title: 'Click-to-Call initiated', variant: 'success' });
      setSearchParams({});
    },
    onError: (err) => {
      pushToast({
        title: 'Click-to-Call failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to start call.',
        variant: 'error',
      });
    },
  });

  const dialLeadMutation = useMutation({
    mutationFn: (lead: DialerLeadRow) =>
      api.post('/dialer/calls', {
        toNumber: lead.phoneE164,
        callerIdNumberId: effectiveCallerId,
        dialerLeadId: lead.id,
        mode: 'MANUAL',
      }),
    onSuccess: () => {
      pushToast({ title: 'Call initiated via Asterisk ARI', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({
        title: 'Call could not be placed',
        description: e instanceof ApiClientError ? e.message : 'Verify Asterisk & Caller ID',
        variant: 'error',
      }),
  });

  const callbackMutation = useMutation({
    mutationFn: () =>
      api.post('/dialer/callbacks', {
        dialerLeadId: callbackLead!.id,
        scheduledFor: new Date(callbackAt).toISOString(),
        notes: callbackNotes || undefined,
      }),
    onSuccess: () => {
      pushToast({ title: 'Callback scheduled', variant: 'success' });
      setCallbackLead(null);
      setCallbackAt('');
      setCallbackNotes('');
      void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
    },
    onError: (e) =>
      pushToast({ title: 'Schedule failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const dispositionMutation = useMutation({
    mutationFn: () =>
      api.post(`/dialer/calls/${dispCall!.id}/disposition`, {
        disposition: dispValue,
        notes: dispNotes || undefined,
      }),
    onSuccess: () => {
      pushToast({
        title: 'Disposition saved',
        description: dispValue === 'DO_NOT_CALL' ? 'Number added to Do-Not-Call list immediately.' : undefined,
        variant: 'success',
      });
      setDispCall(null);
      setDispNotes('');
      void qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      void qc.invalidateQueries({ queryKey: ['dialer-dnc'] });
    },
    onError: (e) =>
      pushToast({ title: 'Disposition failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const addNumberMutation = useMutation({
    mutationFn: () => api.post('/dialer/numbers', newNumber),
    onSuccess: () => {
      pushToast({ title: 'Number added', description: 'You can call with it once our team has approved it.', variant: 'success' });
      setAddNumberOpen(false);
      setNewNumber({
        e164Number: '',
        friendlyName: '',
        countryCode: 'US',
        inboundEnabled: true,
        outboundEnabled: true,
      });
      void qc.invalidateQueries({ queryKey: ['dialer-numbers'] });
    },
    onError: (e) =>
      pushToast({ title: 'Failed to add number', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const deleteNumberMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/dialer/numbers/${id}`),
    onSuccess: () => {
      pushToast({ title: 'Number removed', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-numbers'] });
    },
  });

  const updatePolicyMutation = useMutation({
    mutationFn: (patch: Partial<CallingPolicyDTO>) => api.patch('/dialer/settings', patch),
    onSuccess: () => {
      pushToast({ title: 'Calling policy saved', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-settings'] });
    },
    onError: (e) =>
      pushToast({ title: 'Update failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const addDncMutation = useMutation({
    mutationFn: () => api.post('/dialer/dnc', { phone: dncPhone, reason: dncReason }),
    onSuccess: () => {
      pushToast({ title: 'Added to Do-Not-Call list', variant: 'success' });
      setDncPhone('');
      void qc.invalidateQueries({ queryKey: ['dialer-dnc'] });
    },
    onError: (e) =>
      pushToast({ title: 'DNC add failed', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const removeDncMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/dialer/dnc/${id}`),
    onSuccess: () => {
      pushToast({ title: 'Removed from DNC list', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-dnc'] });
    },
  });

  const ari = healthQuery.data?.asterisk;
  const dograh = healthQuery.data?.dograh;
  const leads = leadsQuery.data?.data ?? [];
  const calls = callsQuery.data?.data ?? [];
  const numbers = numbersQuery.data ?? [];
  const policy = settingsQuery.data;

  return (
    <div className="space-y-4 w-full pb-6">
      {/* Corbel Palette-Matched Hero Header */}
      <div
        data-corbel-hero=""
        className="rounded-[22px] text-white p-5 sm:p-6 border border-white/15 shadow-[0_18px_36px_-22px_rgba(15,35,50,0.45)] flex flex-wrap items-center justify-between gap-3"
        style={{
          background:
            'var(--app-banner-bg, linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%))',
        }}
      >
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-[-0.025em]">
            Smart Dialer
          </h1>
          <p className="text-xs text-white/75 mt-0.5">
            Browser calling, call queues, and AI voice orchestration
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            title={ari?.connected ? `Asterisk ${ari.version} (${ari.latencyMs}ms)` : 'Asterisk offline'}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-white/20 bg-white/12 text-[11px] font-semibold text-white"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${ari?.connected ? 'bg-emerald-300' : 'bg-amber-300'}`} />
            <span>Asterisk</span>
          </span>
          <span
            title={dograh?.connected ? `Dograh v${dograh.version} (${dograh.latencyMs}ms)` : 'Dograh offline'}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-white/20 bg-white/12 text-[11px] font-semibold text-white"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${dograh?.connected ? 'bg-emerald-300' : 'bg-white/40'}`} />
            <span>Dograh</span>
          </span>
          <button
            type="button"
            onClick={() => void healthQuery.refetch()}
            aria-label="Refresh status"
            className="h-7 w-7 rounded-full border border-white/20 bg-white/12 hover:bg-white/20 text-white inline-flex items-center justify-center transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${healthQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Corbel Pill Tab Navigation */}
      <div
        role="tablist"
        aria-label="Smart Dialer sections"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {(
          [
            { id: 'queue', label: 'Call in Queue', icon: ListChecks },
            { id: 'logs', label: 'Call Logs', icon: Phone },
            { id: 'analytics', label: 'Analytics', icon: BarChart3 },
            { id: 'numbers', label: 'Your Numbers', icon: Hash },
            { id: 'settings', label: 'Settings', icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${
                active
                  ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                  : 'bg-white/75 text-[var(--cb-muted,#4c5a65)] border border-[var(--cb-line,rgba(20,32,42,0.09))] hover:bg-white hover:text-[var(--cb-text,#14202a)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Compact Single-Row Softphone Bar (opens Keypad on click) */}
      <WebRtcSoftphone defaultExpanded={false} />

      {clickToCallNumber && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs text-[#065F46]">
          <div className="flex items-center gap-2">
            <Phone className="h-3.5 w-3.5 shrink-0" />
            <span>
              Click-to-Call ready for <strong className="font-mono">{clickToCallNumber}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="h-7 px-3"
              disabled={!effectiveCallerId || clickToCallMut.isPending}
              onClick={() => {
                clickToCallMut.mutate({
                  toNumber: clickToCallNumber,
                  callerIdNumberId: effectiveCallerId,
                  contactId: clickToCallContactId,
                });
              }}
            >
              {clickToCallMut.isPending ? 'Dialing...' : 'Start Call'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[#065F46]"
              onClick={() => setSearchParams({})}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* TAB 1: CALL IN QUEUE */}
      {tab === 'queue' && (
        <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              items={[
                { id: 'dialer', label: 'Dialer Leads' },
                { id: 'sequence', label: 'Sequence Leads' },
              ]}
              value={queueSubTab}
              onChange={(v) => {
                setQueueSubTab(v);
                setLeadPage(1);
              }}
            />

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
              {activeCallerNumbers.length > 0 && (
                <select
                  aria-label="Outbound Caller ID"
                  value={effectiveCallerId}
                  onChange={(e) => setSelectedCallerId(e.target.value)}
                  className="h-8 w-full sm:w-auto max-w-full min-w-0 truncate px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/90 text-xs font-medium text-[var(--cb-text,#14202a)]"
                >
                  {activeCallerNumbers.map((n) => (
                    <option key={n.id} value={n.id}>
                      Caller ID: {n.e164Number} ({n.friendlyName})
                    </option>
                  ))}
                </select>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="h-3.5 w-3.5" /> Import CSV
              </Button>
              {queueSubTab === 'sequence' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncSequencesMutation.isPending}
                  onClick={() => syncSequencesMutation.mutate()}
                >
                  <Workflow className="h-3.5 w-3.5" /> Sync Sequences
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncCrmMutation.isPending}
                  onClick={() => syncCrmMutation.mutate()}
                >
                  <Users className="h-3.5 w-3.5" /> Sync CRM
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => setAddLeadOpen(true)}
                className="bg-[#059669] hover:bg-[#047857] text-white border-0"
              >
                <Plus className="h-3.5 w-3.5" /> Add Lead
              </Button>
            </div>
          </div>

          {/* Sequential Power Dialer Control Bar */}
          <PowerDialerBar
            workspaceId={activeWorkspaceId}
            callerIdNumberId={effectiveCallerId}
            onDialLead={(l) =>
              dialLeadMutation.mutate({
                id: l.id,
                phoneE164: l.phoneE164,
              } as DialerLeadRow)
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={leadSearch}
                onChange={(e) => {
                  setLeadSearch(e.target.value);
                  setLeadPage(1);
                }}
                placeholder="Search name, phone, company, or email..."
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] focus:bg-white text-xs"
              />
            </div>

            {selectedLeadIds.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#6B7280]">{selectedLeadIds.length} selected</span>
                <Button
                  size="sm"
                  variant="danger"
                  loading={removeLeadsMutation.isPending}
                  onClick={() => removeLeadsMutation.mutate(selectedLeadIds)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove from Queue
                </Button>
              </div>
            )}
          </div>

          {leadsQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : leads.length === 0 ? (
            <EmptyState
              icon={<ListChecks className="h-5 w-5" />}
              title={queueSubTab === 'dialer' ? 'No dialer leads in queue' : 'No sequence call tasks queued'}
              description="Add a lead manually or sync existing CRM contacts with valid E.164 phone numbers to begin."
            />
          ) : (
            <div className="overflow-x-auto border border-[#E5E7EB] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E5E7EB] text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    <th className="p-3 w-8">
                      <input
                        type="checkbox"
                        checked={selectedLeadIds.length === leads.length && leads.length > 0}
                        onChange={(e) =>
                          setSelectedLeadIds(e.target.checked ? leads.map((l) => l.id) : [])
                        }
                      />
                    </th>
                    <th className="p-3">Lead</th>
                    <th className="p-3">Phone</th>
                    <th className="p-3">Company / List</th>
                    <th className="p-3">Local Time</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {leads.map((lead) => (
                    <tr key={lead.id} className="hover:bg-[#F8FAFC]">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={selectedLeadIds.includes(lead.id)}
                          onChange={(e) =>
                            setSelectedLeadIds((prev) =>
                              e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id)
                            )
                          }
                        />
                      </td>
                      <td className="p-3">
                        <p className="font-semibold text-[#111827]">
                          {lead.firstName} {lead.lastName}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">{lead.email ?? '—'}</p>
                      </td>
                      <td className="p-3 font-mono text-[#111827]">{lead.phoneE164}</td>
                      <td className="p-3">
                        <p className="text-[#111827]">{lead.company ?? '—'}</p>
                        {lead.list && (
                          <Badge variant="neutral" className="mt-0.5">
                            {lead.list.name}
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 text-[#4B5563] whitespace-nowrap">
                        {localTimeInTz(lead.timezone)}
                        <span className="block text-[10px] text-[#9CA3AF]">{lead.timezone}</span>
                      </td>
                      <td className="p-3">
                        <Badge variant={lead.lastCallStatus === 'COMPLETED' ? 'success' : 'neutral'}>
                          {lead.lastCallStatus ?? lead.queueStatus}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            disabled={!effectiveCallerId || dialLeadMutation.isPending}
                            title={
                              effectiveCallerId
                                ? 'Call via verified Caller ID'
                                : 'Add an active Caller ID in Your Numbers first'
                            }
                            onClick={() => dialLeadMutation.mutate(lead)}
                            className="bg-[#059669] hover:bg-[#047857] text-white border-0 h-7 px-2.5"
                          >
                            <Phone className="h-3 w-3" /> Call
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2"
                            title="Launch Dograh AI Voice Call"
                            onClick={() => {
                              const firstEnabled = (voiceAgentsQuery.data ?? []).find((a) => a.enabled);
                              setSelectedVoiceAgentId(firstEnabled?.id ?? voiceAgentsQuery.data?.[0]?.id ?? '');
                              setAiCallLead(lead);
                            }}
                          >
                            <Bot className="h-3.5 w-3.5 text-emerald-700" />
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2"
                            title="Schedule callback"
                            onClick={() => setCallbackLead(lead)}
                          >
                            <CalendarClock className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 2: CALL LOGS */}
      {tab === 'logs' && (
        <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select
                value={callStatusFilter}
                onChange={(e) => {
                  setCallStatusFilter(e.target.value);
                  setCallPage(1);
                }}
                className="h-9 px-3 rounded-xl border border-[#E5E7EB] bg-white text-xs text-[#111827]"
              >
                <option value="ALL">All Call Statuses</option>
                <option value="COMPLETED">Completed</option>
                <option value="RINGING">Ringing</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="NO_ANSWER">No Answer</option>
                <option value="BUSY">Busy</option>
                <option value="FAILED">Failed</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                api.download('/dialer/calls/export', 'neqtra-call-logs.csv').catch((e) =>
                  pushToast({ title: 'Export failed', description: e instanceof ApiClientError ? e.message : 'Try again in a moment.', variant: 'error' })
                )
              }
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F3F4F6]"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </div>

          {callsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : calls.length === 0 ? (
            <EmptyState
              icon={<Phone className="h-5 w-5" />}
              title="No calls recorded yet"
              description="Persisted inbound and outbound call sessions, durations, dispositions, and provider statuses appear here automatically."
            />
          ) : (
            <div className="overflow-x-auto border border-[#E5E7EB] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E5E7EB] text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    <th className="p-3">Direction / Mode</th>
                    <th className="p-3">From → To</th>
                    <th className="p-3">Started</th>
                    <th className="p-3">Duration</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Disposition</th>
                    <th className="p-3">Media / AI</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {calls.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-[#F8FAFC] cursor-pointer"
                      onClick={() => setSelectedCallId(c.id)}
                    >
                      <td className="p-3">
                        <Badge variant="neutral">{c.direction}</Badge>
                        <span className="block text-[10px] text-[#6B7280] mt-0.5">{c.mode}</span>
                      </td>
                      <td className="p-3 font-mono text-[#111827]">
                        {c.fromNumber} → {c.toNumber}
                      </td>
                      <td className="p-3 text-[#4B5563]">
                        {new Date(c.startedAt).toLocaleString()}
                      </td>
                      <td className="p-3 tabular-nums text-[#111827]">
                        {c.durationSec}s
                        <span className="block text-[10px] text-[#6B7280]">Billable: {c.billableSec}s</span>
                      </td>
                      <td className="p-3">
                        <Badge
                          variant={
                            c.status === 'COMPLETED'
                              ? 'success'
                              : c.status === 'FAILED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {c.status}
                        </Badge>
                      </td>
                      <td className="p-3">
                        {c.disposition ? (
                          <Badge variant={c.disposition === 'DO_NOT_CALL' ? 'danger' : 'brand'}>
                            {c.disposition.replace(/_/g, ' ')}
                          </Badge>
                        ) : (
                          <span className="text-[#9CA3AF]">Unset</span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {c.recordings.length > 0 && <Badge variant="neutral">Rec</Badge>}
                          {c.transcript && <Badge variant="neutral">Tx</Badge>}
                          {c.summary && <Badge variant="success">AI</Badge>}
                          {c.recordings.length === 0 && !c.transcript && !c.summary && (
                            <span className="text-[#9CA3AF]">—</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {[
                            'QUEUED',
                            'VALIDATING',
                            'RESERVED',
                            'INITIATING',
                            'RINGING',
                            'ANSWERED',
                            'IN_PROGRESS',
                            'ON_HOLD',
                          ].includes(c.status) && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-7 px-2.5 text-rose-700 border-rose-200 bg-rose-50 hover:bg-rose-100"
                              disabled={cancelCallMutation.isPending}
                              onClick={() => cancelCallMutation.mutate(c.id)}
                            >
                              Stop
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2"
                            onClick={() => setSelectedCallId(c.id)}
                          >
                            Details
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2.5"
                            disabled={postCallFollowUpMutation.isPending}
                            onClick={() => postCallFollowUpMutation.mutate(c.id)}
                          >
                            Follow-Up
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2.5"
                            onClick={() => {
                              setDispCall(c);
                              setDispValue((c.disposition as (typeof DISPOSITIONS)[number]) || 'INTERESTED');
                              setDispNotes(c.dispositionNotes || '');
                            }}
                          >
                            Disposition
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {postCallPreview && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="success">Post-Call Action &amp; Coaching Ready</Badge>
                  {postCallPreview.approvalId && (
                    <span className="text-xs text-emerald-900 font-medium">
                      Email recap queued in Pending Approvals
                    </span>
                  )}
                  {postCallPreview.callbackCreated && (
                    <Badge variant="brand">Callback Auto-Scheduled</Badge>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setPostCallPreview(null)}
                  className="text-xs text-emerald-800 hover:underline"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg border border-emerald-200/80 bg-white p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900 mb-1.5">
                    Drafted Recap Email
                  </p>
                  <pre className="whitespace-pre-wrap font-sans text-xs text-[#111827] leading-relaxed">
                    {postCallPreview.draftText}
                  </pre>
                </div>
                <div className="rounded-lg border border-emerald-200/80 bg-white p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900 mb-1.5">
                    AI Call Coaching Tips
                  </p>
                  <ul className="space-y-1.5 text-xs text-[#374151] list-disc pl-4">
                    {postCallPreview.coachingTips.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* TAB 3: ANALYTICS */}
      {tab === 'analytics' && <DialerAnalyticsPanel workspaceId={activeWorkspaceId} />}

      {/* TAB 4: YOUR NUMBERS */}
      {tab === 'numbers' && (
        <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Your phone numbers</h2>
              <p className="text-xs text-[#6B7280]">
                Our team checks that a number is yours before you can call with it.
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => setAddNumberOpen(true)}
              className="bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              <Plus className="h-3.5 w-3.5" /> Add number
            </Button>
          </div>

          {numbersQuery.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : numbers.length === 0 ? (
            <EmptyState
              icon={<Hash className="h-5 w-5" />}
              title="No telephone numbers configured"
              description="Add a number from your phone provider to choose what people see when you call."
            />
          ) : (
            <div className="overflow-x-auto border border-[#E5E7EB] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E5E7EB] text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    <th className="p-3">Number (E.164)</th>
                    <th className="p-3">Label</th>
                    <th className="p-3">Capabilities</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {numbers.map((n) => (
                    <tr key={n.id} className="hover:bg-[#F8FAFC]">
                      <td className="p-3 font-mono font-semibold text-[#111827]">{n.e164Number}</td>
                      <td className="p-3">
                        <p className="text-[#111827]">{n.friendlyName}</p>
                        <p className="text-[10.5px] text-[#6B7280]">Country: {n.countryCode}</p>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          {n.inboundEnabled && <Badge variant="neutral">Inbound</Badge>}
                          {n.outboundEnabled && <Badge variant="neutral">Outbound</Badge>}
                          {n.verifiedCallerId ? (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" /> Approved
                            </Badge>
                          ) : (
                            <Badge variant="warning">Waiting for approval</Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <Badge variant={n.status === 'ACTIVE' ? 'success' : 'warning'}>{n.status}</Badge>
                      </td>
                      <td className="p-3 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50"
                          onClick={() => deleteNumberMutation.mutate(n.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 5: SETTINGS, VOICE AGENTS & DNC */}
      {tab === 'settings' && (
        <div className="space-y-5">
          <VoiceAgentsPanel workspaceId={activeWorkspaceId} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
            <div className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-[#4B5563]" />
              <h2 className="text-sm font-semibold text-[#111827]">Workspace Calling Policy</h2>
            </div>

            {policy ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Calling Start Hour (0–23)"
                    type="number"
                    defaultValue={policy.callingStartHour}
                    onBlur={(e) =>
                      updatePolicyMutation.mutate({ callingStartHour: Number(e.target.value) })
                    }
                  />
                  <Input
                    label="Calling End Hour (1–24)"
                    type="number"
                    defaultValue={policy.callingEndHour}
                    onBlur={(e) =>
                      updatePolicyMutation.mutate({ callingEndHour: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Max Call Duration (sec)"
                    type="number"
                    defaultValue={policy.maxCallDurationSec}
                    onBlur={(e) =>
                      updatePolicyMutation.mutate({ maxCallDurationSec: Number(e.target.value) })
                    }
                  />
                  <Input
                    label="Daily Call Limit"
                    type="number"
                    defaultValue={policy.dailyCallLimit}
                    onBlur={(e) =>
                      updatePolicyMutation.mutate({ dailyCallLimit: Number(e.target.value) })
                    }
                  />
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC]">
                  <div>
                    <p className="font-semibold text-[#111827]">Call Recording (Disabled by default)</p>
                    <p className="text-[11px] text-[#6B7280]">Requires disclosure &amp; jurisdiction compliance</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={policy.recordingEnabled}
                    onChange={(e) =>
                      updatePolicyMutation.mutate({ recordingEnabled: e.target.checked })
                    }
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC]">
                  <div>
                    <p className="font-semibold text-[#111827]">AI Voice Calling (Disabled by default)</p>
                    <p className="text-[11px] text-[#6B7280]">Enable Dograh AI autonomous calling for approved lists</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={policy.aiVoiceCallingEnabled}
                    onChange={(e) =>
                      updatePolicyMutation.mutate({ aiVoiceCallingEnabled: e.target.checked })
                    }
                  />
                </label>
              </div>
            ) : (
              <Skeleton className="h-32 w-full" />
            )}
          </Card>

          <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
            <div className="flex items-center gap-2">
              <Ban className="h-4 w-4 text-rose-600" />
              <h2 className="text-sm font-semibold text-[#111827]">Do-Not-Call (DNC) Suppression List</h2>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={dncPhone}
                onChange={(e) => setDncPhone(e.target.value)}
                placeholder="+14155550199"
                className="flex-1 h-9 px-3 rounded-xl border border-[#E5E7EB] text-xs font-mono"
              />
              <Button
                size="sm"
                variant="danger"
                loading={addDncMutation.isPending}
                disabled={!dncPhone.trim()}
                onClick={() => addDncMutation.mutate()}
              >
                Suppress
              </Button>
            </div>

            <div className="divide-y divide-[#F1F5F9] max-h-60 overflow-y-auto text-xs">
              {(dncQuery.data ?? []).length === 0 ? (
                <p className="text-[#6B7280] py-4 text-center">No suppressed numbers yet.</p>
              ) : (
                (dncQuery.data ?? []).map((entry) => (
                  <div key={entry.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold text-[#111827]">{entry.phoneE164}</p>
                      <p className="text-[10.5px] text-[#6B7280]">
                        {entry.source} · {entry.reason}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600 h-7 px-2"
                      onClick={() => removeDncMutation.mutate(entry.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </Card>
          </div>
        </div>
      )}

      <LeadImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void qc.invalidateQueries({ queryKey: ['dialer-leads'] })}
      />

      {/* Modal: Launch Dograh AI Voice Call */}
      <Modal
        open={Boolean(aiCallLead)}
        onClose={() => setAiCallLead(null)}
        title={`Launch AI Voice Call — ${aiCallLead?.firstName ?? ''}`}
        description="Checks calling policy, DNC suppression, local calling hours, and reserves credits before invoking Dograh AI."
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setAiCallLead(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={aiCallMutation.isPending}
              disabled={!selectedVoiceAgentId || !effectiveCallerId}
              onClick={() => aiCallMutation.mutate()}
              className="bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              <Bot className="h-3.5 w-3.5" /> Start AI Voice Call
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E5E7EB]">
            <p className="font-semibold text-[#111827]">
              {aiCallLead?.firstName} {aiCallLead?.lastName}
            </p>
            <p className="font-mono text-[#4B5563] mt-0.5">
              {aiCallLead?.phoneE164} · {aiCallLead?.timezone}
            </p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">Voice Agent</label>
            <select
              value={selectedVoiceAgentId}
              onChange={(e) => setSelectedVoiceAgentId(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-[#E5E7EB] text-xs"
            >
              {(voiceAgentsQuery.data ?? []).length === 0 ? (
                <option value="">No Voice Agents — create one in Settings</option>
              ) : (
                (voiceAgentsQuery.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.enabled ? '(Enabled)' : '(Disabled)'}
                  </option>
                ))
              )}
            </select>
          </div>
          {!effectiveCallerId && (
            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
              Configure an active outbound Caller ID in <strong>Your Numbers</strong> first.
            </p>
          )}
        </div>
      </Modal>

      {/* Modal: Add Lead */}
      <Modal
        open={addLeadOpen}
        onClose={() => setAddLeadOpen(false)}
        title="Add Lead to Smart Dialer Queue"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setAddLeadOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={addLeadMutation.isPending}
              disabled={!newLead.firstName.trim() || !newLead.phone.trim()}
              onClick={() => addLeadMutation.mutate()}
            >
              Add to Queue
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="First Name"
              value={newLead.firstName}
              onChange={(e) => setNewLead((s) => ({ ...s, firstName: e.target.value }))}
            />
            <Input
              label="Last Name"
              value={newLead.lastName}
              onChange={(e) => setNewLead((s) => ({ ...s, lastName: e.target.value }))}
            />
          </div>
          <Input
            label="Phone Number (E.164)"
            placeholder="+14155552671"
            value={newLead.phone}
            onChange={(e) => setNewLead((s) => ({ ...s, phone: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Company"
              value={newLead.company}
              onChange={(e) => setNewLead((s) => ({ ...s, company: e.target.value }))}
            />
            <Input
              label="List Name"
              placeholder="Q4 Outbound"
              value={newLead.listName}
              onChange={(e) => setNewLead((s) => ({ ...s, listName: e.target.value }))}
            />
          </div>
          <Input
            label="Email"
            type="email"
            value={newLead.email}
            onChange={(e) => setNewLead((s) => ({ ...s, email: e.target.value }))}
          />
        </div>
      </Modal>

      {/* Modal: Configure BYO SIP Number */}
      <Modal
        open={addNumberOpen}
        onClose={() => setAddNumberOpen(false)}
        title="Add a phone number"
        description="A number you already have at your phone provider. Our team approves it before you can call with it."
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setAddNumberOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={addNumberMutation.isPending}
              disabled={!newNumber.e164Number.trim() || !newNumber.friendlyName.trim()}
              onClick={() => addNumberMutation.mutate()}
            >
              Save Number
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="E.164 Telephone Number"
            placeholder="+14155550100"
            value={newNumber.e164Number}
            onChange={(e) => setNewNumber((s) => ({ ...s, e164Number: e.target.value }))}
          />
          <Input
            label="Friendly Label"
            placeholder="US Sales Main Line"
            value={newNumber.friendlyName}
            onChange={(e) => setNewNumber((s) => ({ ...s, friendlyName: e.target.value }))}
          />
          <Input
            label="Country Code (ISO-2)"
            placeholder="US"
            value={newNumber.countryCode}
            onChange={(e) => setNewNumber((s) => ({ ...s, countryCode: e.target.value.toUpperCase() }))}
          />
        </div>
      </Modal>

      {/* Modal: Schedule Callback */}
      <Modal
        open={Boolean(callbackLead)}
        onClose={() => setCallbackLead(null)}
        title={`Schedule Callback — ${callbackLead?.firstName ?? ''}`}
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setCallbackLead(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={callbackMutation.isPending}
              disabled={!callbackAt}
              onClick={() => callbackMutation.mutate()}
            >
              Schedule
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Callback Date & Time"
            type="datetime-local"
            value={callbackAt}
            onChange={(e) => setCallbackAt(e.target.value)}
          />
          <Input
            label="Notes"
            value={callbackNotes}
            onChange={(e) => setCallbackNotes(e.target.value)}
            placeholder="Follow up on pricing questions"
          />
        </div>
      </Modal>

      {/* Modal: Record Call Disposition */}
      <Modal
        open={Boolean(dispCall)}
        onClose={() => setDispCall(null)}
        title="Record Call Disposition"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setDispCall(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={dispositionMutation.isPending}
              onClick={() => dispositionMutation.mutate()}
            >
              Save Disposition
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">Disposition</label>
            <select
              value={dispValue}
              onChange={(e) => setDispValue(e.target.value as (typeof DISPOSITIONS)[number])}
              className="w-full h-9 px-3 rounded-xl border border-[#E5E7EB] text-xs"
            >
              {DISPOSITIONS.map((d) => (
                <option key={d} value={d}>
                  {d.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="SDR Notes"
            value={dispNotes}
            onChange={(e) => setDispNotes(e.target.value)}
            placeholder="Key takeaways from the call..."
          />
        </div>
      </Modal>

      <CallDetailDrawer callId={selectedCallId} onClose={() => setSelectedCallId(null)} />
    </div>
  );
}
