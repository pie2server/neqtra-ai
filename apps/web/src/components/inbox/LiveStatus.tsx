import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useLiveConnection } from '../../hooks/useRealtimeEvents';
import { api } from '../../lib/api';
import { startOneClickConnect } from '../../lib/integrations';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';

export interface Mailbox {
  name: string;
  provider: 'GMAIL' | 'OUTLOOK';
  twoWay: boolean;
  state: 'live' | 'delayed' | 'signed_out';
}

export function useMailboxes() {
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  return useQuery({
    queryKey: ['mailboxes', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<Mailbox[]>('/conversations/mailboxes'),
    enabled: Boolean(activeOrgId),
    refetchInterval: 30_000,
  });
}

/** Tells whether new mail is arriving by itself right now. */
export function LiveStatus() {
  const online = useLiveConnection((s) => s.online);
  const pushToast = useToastStore((s) => s.push);
  const { data } = useMailboxes();
  const reconnect = useMutation({
    mutationFn: () => startOneClickConnect('GMAIL'),
    onError: (err) =>
      pushToast({ title: 'Could not open Google', description: err.message, variant: 'error' }),
  });
  if (!data?.length) return null;

  const signedOut = data.find((m) => m.state === 'signed_out');
  if (signedOut) {
    return (
      <Link to="/app/integrations" className="text-xs font-medium text-[#B91C1C] underline">
        Reconnect {signedOut.name}
      </Link>
    );
  }
  const live = online && data.every((m) => m.state === 'live');
  const oneWay = data.find((m) => m.provider === 'GMAIL' && !m.twoWay);
  return (
    <>
    <span
      role="status"
      title={
        live
          ? `New mail from ${data.map((m) => m.name).join(', ')} appears here within seconds`
          : 'Trying to reach the mailbox again'
      }
      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 border backdrop-blur-sm ${
        live
          ? 'bg-[#ECFDF5]/90 border-[#A7F3D0] text-[#047857]'
          : 'bg-amber-50/90 border-amber-200 text-[#92400E]'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`} />
      {live ? 'Live' : 'Reconnecting…'}
    </span>
    {oneWay && (
      <button
        type="button"
        disabled={reconnect.isPending}
        onClick={() => reconnect.mutate()}
        title={`Sign in to ${oneWay.name} again, so that reading, archiving and deleting here also happens in Gmail`}
        className="hidden sm:inline-flex items-center h-7 px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/85 hover:bg-white text-[11px] font-semibold text-[var(--cb-primary-ink,#1d5578)] whitespace-nowrap shrink-0 transition-colors"
      >
        Enable 2-way sync
      </button>
    )}
    </>
  );
}
