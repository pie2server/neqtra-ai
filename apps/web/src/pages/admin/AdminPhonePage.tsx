import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { hasAdminPermission } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { AdminDataTable, type AdminColumn } from '../../components/admin/AdminDataTable';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge, Card } from '../../components/ui/Primitives';

interface NumberRow {
  id: string;
  e164Number: string;
  friendlyName: string;
  verifiedCallerId: boolean;
  createdAt: string;
  organizationName: string;
  receptionist: string | null;
}

interface ReceptionistRow {
  id: string;
  organizationName: string;
  businessName: string;
  number: string | null;
  enabled: boolean;
  hasBackupPhone: boolean;
  creditsRemaining: number;
  problem: string | null;
  calls7d: number;
  minutes7d: number;
  lastCallAt: string | null;
}

export function AdminPhonePage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);
  const can = (p: Parameters<typeof hasAdminPermission>[2]) =>
    hasAdminPermission(Boolean(user?.isPlatformAdmin), user?.adminPermissions ?? [], p);
  const mayChange = can('admin:orgs:manage');
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');

  const overview = useQuery({
    queryKey: ['admin-telephony-overview'],
    enabled: can('admin:overview:read'),
    queryFn: () =>
      api.get<{ allCallsStopped: boolean; live: { activeCalls: number; failedCalls24h: number } }>(
        '/admin/telephony/overview'
      ),
  });
  const numbers = useQuery({
    queryKey: ['admin-telephony-numbers', page],
    queryFn: () => api.getPage<NumberRow>(`/admin/telephony/numbers?page=${page}`),
    placeholderData: keepPreviousData,
  });

  const receptionists = useQuery({
    queryKey: ['admin-receptionists'],
    queryFn: () => api.get<ReceptionistRow[]>('/admin/telephony/receptionists'),
  });

  const onError = (err: unknown) =>
    pushToast({
      title: 'Not changed',
      description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
      variant: 'error',
    });
  const verifyMutation = useMutation({
    mutationFn: ({ id, verified }: { id: string; verified: boolean }) =>
      api.patch(`/admin/telephony/numbers/${id}`, { verified }),
    onSuccess: (_, { verified }) => {
      pushToast({ title: verified ? 'Number approved' : 'Approval withdrawn', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin-telephony-numbers'] });
    },
    onError,
  });
  const receptionistMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled?: boolean }) =>
      api.patch(`/admin/telephony/receptionists/${id}`, { enabled }),
    onSuccess: (_, { enabled }) => {
      pushToast({
        title: enabled === undefined ? 'Connected again' : enabled ? 'Inbound calls turned on' : 'Inbound calls turned off',
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-receptionists'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-telephony-numbers'] });
    },
    onError,
  });
  const stopped = Boolean(overview.data?.allCallsStopped);
  const stopMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/telephony/emergency', {
        action: stopped ? 'ENABLE_ALL_OUTBOUND' : 'DISABLE_ALL_OUTBOUND',
        reason: reason.trim(),
      }),
    onSuccess: () => {
      pushToast({ title: stopped ? 'Outgoing calls are allowed again' : 'All outgoing calls are stopped', variant: 'success' });
      setAsking(false);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['admin-telephony-overview'] });
    },
    onError,
  });

  const columns: AdminColumn<NumberRow>[] = [
    {
      key: 'number',
      header: 'Number',
      render: (n) => (
        <div>
          <p className="font-mono font-semibold text-ink">{n.e164Number}</p>
          <p className="text-[11px] text-ink3">{n.friendlyName}</p>
        </div>
      ),
    },
    { key: 'org', header: 'Organization', render: (n) => n.organizationName },
    { key: 'added', header: 'Added', render: (n) => new Date(n.createdAt).toLocaleDateString() },
    {
      key: 'state',
      header: 'Ownership',
      render: (n) =>
        n.verifiedCallerId ? <Badge variant="success">Approved</Badge> : <Badge variant="warning">Waiting</Badge>,
    },
    {
      key: 'receptionist',
      header: 'Inbound calls',
      render: (n) =>
        n.receptionist === 'Live' ? <Badge variant="success">Answering</Badge> : (n.receptionist ?? '—'),
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (n) =>
        mayChange && (
          <Button
            size="sm"
            variant={n.verifiedCallerId ? 'ghost' : 'secondary'}
            aria-label={`${n.verifiedCallerId ? 'Withdraw approval of' : 'Approve'} ${n.e164Number}`}
            disabled={verifyMutation.isPending}
            onClick={() => verifyMutation.mutate({ id: n.id, verified: !n.verifiedCallerId })}
          >
            {n.verifiedCallerId ? 'Withdraw' : 'Approve'}
          </Button>
        ),
    },
  ];

  const receptionistColumns: AdminColumn<ReceptionistRow>[] = [
    {
      key: 'business',
      header: 'Customer',
      render: (r) => (
        <div>
          <p className="font-semibold text-ink">{r.businessName}</p>
          <p className="text-[11px] text-ink3">{r.organizationName}</p>
        </div>
      ),
    },
    { key: 'number', header: 'Number', render: (r) => <span className="font-mono">{r.number ?? '—'}</span> },
    {
      key: 'state',
      header: 'State',
      render: (r) =>
        r.problem ? (
          <span className={r.enabled ? 'text-amber-700' : 'text-ink3'}>{r.problem}</span>
        ) : (
          <Badge variant="success">Answering</Badge>
        ),
    },
    {
      key: 'calls',
      header: 'Last 7 days',
      render: (r) => (
        <div>
          <p>
            {r.calls7d} calls, {r.minutes7d} min
          </p>
          {r.lastCallAt && <p className="text-[11px] text-ink3">Last {new Date(r.lastCallAt).toLocaleString()}</p>}
        </div>
      ),
    },
    { key: 'credits', header: 'Credits left', render: (r) => r.creditsRemaining.toLocaleString() },
    { key: 'backup', header: 'Backup phone', render: (r) => (r.hasBackupPhone ? 'Yes' : <span className="text-amber-700">None</span>) },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (r) =>
        mayChange && (
          <div className="flex justify-end gap-1.5">
            {r.enabled && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Connect ${r.businessName} again`}
                disabled={receptionistMutation.isPending}
                onClick={() => receptionistMutation.mutate({ id: r.id })}
              >
                Reconnect
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Turn ${r.enabled ? 'off' : 'on'} ${r.businessName}`}
              disabled={receptionistMutation.isPending}
              onClick={() =>
                (!r.enabled || window.confirm(`Turn off inbound calls for ${r.businessName}? The AI stops answering them.`)) &&
                receptionistMutation.mutate({ id: r.id, enabled: !r.enabled })
              }
            >
              {r.enabled ? 'Turn off' : 'Turn on'}
            </Button>
          </div>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-ink">Inbound Calls</h1>
        <p className="text-xs text-ink3 mt-0.5">
          Every customer’s call answering and phone numbers. What callers said stays with the customer.
        </p>
      </div>

      <AdminDataTable
        columns={receptionistColumns}
        rows={receptionists.data ?? []}
        rowKey={(r) => r.id}
        loading={receptionists.isLoading}
        error={receptionists.isError ? 'The list could not be loaded.' : null}
        onRetry={() => receptionists.refetch()}
        emptyIcon={<Phone className="h-5 w-5" />}
        emptyTitle="No customer answers calls yet"
        emptyDescription="A customer shows up here once their inbound calls are set up."
      />

      <div>
        <h2 className="text-sm font-semibold text-ink">Phone numbers</h2>
        <p className="text-xs text-ink3 mt-0.5">
          Approve a number only when the customer has shown that it is theirs. Until then they can’t call with it, and the AI doesn’t answer it.
        </p>
      </div>

      {overview.data && (
        <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">
              {stopped ? 'All outgoing calls are stopped' : 'Outgoing calls are allowed'}
            </p>
            <p className="text-xs text-ink3 mt-0.5">
              {overview.data.live.activeCalls} in progress · {overview.data.live.failedCalls24h} failed in the last 24 hours
            </p>
          </div>
          {mayChange && (
            <Button variant={stopped ? 'secondary' : 'danger'} onClick={() => setAsking(true)}>
              {stopped ? 'Allow calls again' : 'Stop all outgoing calls'}
            </Button>
          )}
        </Card>
      )}

      <AdminDataTable
        columns={columns}
        rows={numbers.data?.data ?? []}
        rowKey={(n) => n.id}
        loading={numbers.isLoading}
        error={numbers.isError ? 'The numbers could not be loaded.' : null}
        onRetry={() => numbers.refetch()}
        emptyIcon={<Phone className="h-5 w-5" />}
        emptyTitle="No numbers yet"
        emptyDescription="Numbers that customers add show up here."
        page={page}
        totalPages={numbers.data?.meta.totalPages}
        total={numbers.data?.meta.total}
        onPageChange={setPage}
      />

      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={stopped ? 'Allow outgoing calls again?' : 'Stop all outgoing calls?'}
        description={
          stopped
            ? 'Customers you paused one by one stay paused.'
            : 'No customer can start a call until you allow it again. Calls in progress go on.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              variant={stopped ? undefined : 'danger'}
              loading={stopMutation.isPending}
              disabled={reason.trim().length < 4}
              onClick={() => stopMutation.mutate()}
            >
              {stopped ? 'Allow calls' : 'Stop calls'}
            </Button>
          </>
        }
      >
        <Input label="Reason, for the audit log" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </div>
  );
}
