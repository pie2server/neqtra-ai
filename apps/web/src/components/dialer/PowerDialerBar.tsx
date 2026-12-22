import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FastForward, Pause, Phone, Play, SkipForward, Square, Zap } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge } from '../ui/Primitives';
import { Button } from '../ui/Button';

interface ActiveSessionDTO {
  session: {
    id: string;
    status: 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'COMPLETED';
    callsAttempted: number;
    callsConnected: number;
  };
  currentItem: {
    id: string;
    position: number;
    dialerLead: {
      id: string;
      firstName: string;
      lastName: string;
      phoneE164: string;
      company: string | null;
      email: string | null;
      timezone: string;
    };
  } | null;
  remainingCount: number;
}

export function PowerDialerBar({
  workspaceId,
  callerIdNumberId,
  onDialLead,
}: {
  workspaceId: string | null;
  callerIdNumberId: string;
  onDialLead: (lead: { id: string; phoneE164: string }) => void;
}) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const sessionQuery = useQuery({
    queryKey: ['dialer-active-session', workspaceId],
    queryFn: () => api.get<ActiveSessionDTO | null>('/dialer/sessions/active'),
    enabled: Boolean(workspaceId),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['dialer-active-session'] });
    void qc.invalidateQueries({ queryKey: ['dialer-leads'] });
  };

  const startMutation = useMutation({
    mutationFn: () =>
      api.post('/dialer/sessions', {
        callerIdNumberId: callerIdNumberId || undefined,
      }),
    onSuccess: () => {
      pushToast({ title: 'Sequential Power Dialer started', variant: 'success' });
      invalidate();
    },
    onError: (e) =>
      pushToast({
        title: 'Cannot start Power Dialer',
        description: e instanceof ApiClientError ? e.message : 'Add eligible leads first',
        variant: 'error',
      }),
  });

  const nextMutation = useMutation({
    mutationFn: ({ id, markPreviousStatus }: { id: string; markPreviousStatus: 'COMPLETED' | 'SKIPPED' }) =>
      api.post(`/dialer/sessions/${id}/next`, { markPreviousStatus }),
    onSuccess: () => invalidate(),
    onError: (e) =>
      pushToast({ title: 'Could not advance queue', description: e instanceof ApiClientError ? e.message : 'Error', variant: 'error' }),
  });

  const controlMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'pause' | 'resume' | 'stop' }) =>
      api.post(`/dialer/sessions/${id}/${action}`, {}),
    onSuccess: (_, vars) => {
      const label = vars.action === 'pause' ? 'paused' : vars.action === 'resume' ? 'resumed' : 'stopped';
      pushToast({ title: `Power Dialer ${label}`, variant: 'default' });
      invalidate();
    },
  });

  const active = sessionQuery.data;

  if (!active) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E5E7EB]">
        <div className="flex items-center gap-2 text-xs text-[#374151]">
          <Zap className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span className="font-semibold text-[#111827]">Sequential Power Dialer</span>
          <span className="text-[#6B7280] hidden sm:inline">· 1 authorized call at a time per SDR</span>
        </div>
        <Button
          size="sm"
          loading={startMutation.isPending}
          onClick={() => startMutation.mutate()}
          className="h-8 px-3 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white border-0 text-xs"
        >
          <Play className="h-3 w-3" /> Start Dialing
        </Button>
      </div>
    );
  }

  const lead = active.currentItem?.dialerLead;
  const isPaused = active.session.status === 'PAUSED';

  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant={isPaused ? 'warning' : 'success'}>
            {isPaused ? 'Power Dialer Paused' : 'Power Dialer Active'}
          </Badge>
          <span className="text-xs text-[#374151] tabular-nums">
            {active.session.callsAttempted} attempted · {active.remainingCount} remaining
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {isPaused ? (
            <Button
              size="sm"
              variant="secondary"
              className="h-7 px-2.5"
              onClick={() => controlMutation.mutate({ id: active.session.id, action: 'resume' })}
            >
              <Play className="h-3 w-3" /> Resume
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              className="h-7 px-2.5"
              onClick={() => controlMutation.mutate({ id: active.session.id, action: 'pause' })}
            >
              <Pause className="h-3 w-3" /> Pause
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            className="h-7 px-2.5"
            onClick={() => controlMutation.mutate({ id: active.session.id, action: 'stop' })}
          >
            <Square className="h-3 w-3" /> Stop
          </Button>
        </div>
      </div>

      {lead && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white border border-emerald-200/80 px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#111827] truncate">
              Current Lead: {lead.firstName} {lead.lastName}
              {lead.company ? ` · ${lead.company}` : ''}
            </p>
            <p className="text-[11px] font-mono text-[#4B5563]">
              {lead.phoneE164} · {lead.timezone}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              disabled={isPaused || !callerIdNumberId}
              onClick={() => onDialLead({ id: lead.id, phoneE164: lead.phoneE164 })}
              className="h-8 px-3 bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              <Phone className="h-3 w-3" /> Dial Now
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={isPaused || nextMutation.isPending}
              className="h-8 px-2.5"
              onClick={() =>
                nextMutation.mutate({ id: active.session.id, markPreviousStatus: 'SKIPPED' })
              }
            >
              <SkipForward className="h-3 w-3" /> Skip
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={isPaused || nextMutation.isPending}
              className="h-8 px-2.5"
              onClick={() =>
                nextMutation.mutate({ id: active.session.id, markPreviousStatus: 'COMPLETED' })
              }
            >
              <FastForward className="h-3 w-3" /> Next Lead
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
