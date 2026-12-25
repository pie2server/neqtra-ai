import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiClientError } from '../../../lib/api';
import { useToastStore } from '../../../store/toast';
import { useAuthStore } from '../../../store/auth';
import { Badge, Card } from '../../ui/Primitives';
import { Button } from '../../ui/Button';
import { AuditTimeline, ConfirmationDialog, StatusIndicator } from '../AdminPrimitives';
import type { TenantDetailDTO } from './types';

export function TenantOverviewSection({ org }: { org: TenantDetailDTO }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const myOrganizations = useAuthStore((s) => s.user?.organizations);
  const [noteInput, setNoteInput] = useState('');
  const [confirmSuspend, setConfirmSuspend] = useState(false);

  const suspendMutation = useMutation({
    mutationFn: (suspend: boolean) =>
      api.post(
        `/admin/tenants/${org.id}/${suspend ? 'suspend' : 'reactivate'}`,
        suspend ? { reason: 'Suspended from Tenant Control workspace' } : {}
      ),
    onSuccess: (_, suspend) => {
      setConfirmSuspend(false);
      pushToast({
        title: suspend ? 'Organization suspended (customer data preserved)' : 'Organization reactivated',
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-directory'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Status change failed', variant: 'error' }),
  });

  const noteMutation = useMutation({
    mutationFn: (content: string) => api.post(`/admin/organizations/${org.id}/notes`, { content }),
    onSuccess: () => {
      setNoteInput('');
      pushToast({ title: 'Internal admin note recorded', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed to add note', variant: 'error' }),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        <Card className="p-4">
          <p className="text-[#6B7280]">Environment Status</p>
          <div className="mt-1.5 flex items-center gap-2">
            <StatusIndicator status={org.status} />
          </div>
          <p className="text-[11px] text-[#6B7280] mt-2 truncate">
            Billing: {org.billingEmail ?? 'Not configured'}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-[#6B7280]">Plan &amp; Credits</p>
          <p className="text-base font-bold text-[#111827] mt-1">
            {org.subscription?.plan.name ?? 'No Active Plan'}
          </p>
          <p className="text-[11px] text-[#6B7280] mt-1">
            {(org.subscription?.creditsRemaining ?? 0).toLocaleString()} credits · {org.subscription?.status ?? 'NONE'}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-[#6B7280]">Seat &amp; Workspace Scale</p>
          <p className="text-base font-bold text-[#111827] mt-1">
            {org._count.members} users · {org._count.workspaces} workspaces
          </p>
          <p className="text-[11px] text-[#6B7280] mt-1">
            {org._count.leads} leads · {org._count.conversations} threads
          </p>
        </Card>

        <Card className="p-4 flex flex-col justify-between">
          <div>
            <p className="text-[#6B7280]">Account Governance</p>
            <p className="text-[11px] text-[#4B5563] mt-1">
              Suspension blocks tenant API mutations while preserving configuration and history.
            </p>
          </div>
          <div className="mt-3">
            {org.status === 'SUSPENDED' ? (
              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                loading={suspendMutation.isPending}
                onClick={() => suspendMutation.mutate(false)}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" /> Reactivate Organization
              </Button>
            ) : myOrganizations?.some((o) => o.id === org.id) ? (
              <p className="text-xs text-[#6B7280]">This is your own business.</p>
            ) : (
              <Button size="sm" variant="danger" className="w-full" onClick={() => setConfirmSuspend(true)}>
                <ShieldAlert className="h-3.5 w-3.5" /> Suspend Organization
              </Button>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Isolated Workspaces ({org.workspaces.length})
            </h3>
          </div>
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {org.workspaces.map((w) => (
              <div key={w.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#111827]">{w.name}</p>
                  <p className="text-[11px] font-mono text-[#6B7280]">
                    {w.slug} · TZ: {w.timezone}
                  </p>
                </div>
                <span className="text-[11px] text-[#4B5563] tabular-nums">
                  {w._count.leads} leads · {w._count.agents} agents · {w._count.integrations} integrations
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Internal Account Notes ({org.adminNotes.length})
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Record audited internal operator note..."
              className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
            />
            <Button
              size="sm"
              disabled={noteInput.trim().length < 2}
              loading={noteMutation.isPending}
              onClick={() => noteMutation.mutate(noteInput.trim())}
            >
              Add Note
            </Button>
          </div>
          <div className="divide-y divide-[#F0F0F0] text-xs max-h-48 overflow-y-auto">
            {org.adminNotes.length === 0 ? (
              <p className="text-[#6B7280] py-4">No internal notes recorded for this organization.</p>
            ) : (
              org.adminNotes.map((n) => (
                <div key={n.id} className="py-2">
                  <p className="text-[#111827]">{n.content}</p>
                  <p className="text-[10px] text-[#6B7280] mt-0.5">
                    {n.author.email} · {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Support History ({org.supportTickets.length})
          </h3>
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {org.supportTickets.length === 0 ? (
              <p className="text-[#6B7280] py-4">No support tickets filed for this tenant.</p>
            ) : (
              org.supportTickets.map((t) => (
                <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#111827] truncate">{t.subject}</p>
                    <p className="text-[11px] text-[#6B7280]">
                      Severity: {t.severity} · {new Date(t.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <Badge variant="neutral">{t.status}</Badge>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Recent Organization Audit Events
          </h3>
          <AuditTimeline events={org.activity.slice(0, 8)} />
        </Card>
      </div>

      <ConfirmationDialog
        open={confirmSuspend}
        onClose={() => setConfirmSuspend(false)}
        onConfirm={() => suspendMutation.mutate(true)}
        loading={suspendMutation.isPending}
        title={`Suspend ${org.name}?`}
        description="Tenant members will be blocked from writes until reactivated. Customer workspaces, leads, and configuration snapshots remain untouched."
        confirmLabel="Suspend Organization"
        danger
      />
    </div>
  );
}
