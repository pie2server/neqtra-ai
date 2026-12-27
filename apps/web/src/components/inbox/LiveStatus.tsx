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
  maySend: boolean;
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

/** For a Gmail that was connected for reading only: replies can't go out until it is allowed. */
export function AllowSending({ className }: { className: string }) {
  const pushToast = useToastStore((s) => s.push);
  const readOnly = useMailboxes().data?.find((m) => m.state !== 'signed_out' && !m.maySend);
  const reconnect = useMutation({
    mutationFn: () => startOneClickConnect('GMAIL'),
    onError: (err) =>
      pushToast({ title: 'Could not open Google', description: err.message, variant: 'error' }),
  });
  if (!readOnly) return null;
  return (
    <button
      type="button"
      disabled={reconnect.isPending}
      onClick={() => reconnect.mutate()}
      title={`${readOnly.name} is connected for reading only. Sign in to Google again and allow sending, so that replies can go out.`}
      className={`${className} items-center h-7 px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 hover:bg-surface text-[11px] font-semibold text-[var(--cb-primary-ink,#1d5578)] whitespace-nowrap shrink-0 transition-colors`}
    >
      Allow sending
    </button>
  );
}

/** Tells whether new mail is arriving by itself right now. */
export function LiveStatus() {
  const online = useLiveConnection((s) => s.online);
  const { data } = useMailboxes();
  if (!data?.length) return null;

  const signedOut = data.find((m) => m.state === 'signed_out');
  if (signedOut) {
    return (
      <Link to="/app/integrations" className="text-xs font-medium text-red-700 underline">
        Reconnect {signedOut.name}
      </Link>
    );
  }
  const live = online && data.every((m) => m.state === 'live');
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
          ? 'bg-emerald-50/90 border-emerald-200 text-emerald-700'
          : 'bg-amber-50/90 border-amber-200 text-amber-800'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`} />
      {live ? 'Live' : 'Reconnecting…'}
    </span>
    <AllowSending className="hidden sm:inline-flex" />
    </>
  );
}
