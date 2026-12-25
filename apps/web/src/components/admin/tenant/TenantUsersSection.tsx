import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MailX, ShieldAlert, UserX } from 'lucide-react';
import { api, ApiClientError } from '../../../lib/api';
import { useToastStore } from '../../../store/toast';
import { Badge, Card } from '../../ui/Primitives';
import { Button } from '../../ui/Button';
import { ConfirmationDialog, StatusIndicator } from '../AdminPrimitives';
import type { TenantDetailDTO } from './types';

const ASSIGNABLE_DOWNGRADE_ROLES = ['ORG_OWNER', 'ADMIN', 'MANAGER', 'SALES_REP', 'VIEWER'] as const;

export function TenantUsersSection({ org }: { org: TenantDetailDTO }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [removeTarget, setRemoveTarget] = useState<TenantDetailDTO['members'][number] | null>(null);

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string }) =>
      api.post(`/admin/users/${userId}/memberships`, { organizationId: org.id, role }),
    onSuccess: () => {
      pushToast({ title: 'Membership role updated (API keys/invites revalidated)', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Role change blocked', variant: 'error' }),
  });

  const removeMutation = useMutation({
    mutationFn: (userId: string) => api.delete(`/admin/users/${userId}/memberships/${org.id}`),
    onSuccess: () => {
      setRemoveTarget(null);
      pushToast({ title: 'Organization membership removed safely', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Removal blocked', variant: 'error' }),
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: (userId: string) => api.post(`/admin/users/${userId}/revoke-sessions`, {}),
    onSuccess: () => {
      pushToast({ title: 'All user refresh & active JWT sessions revoked', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Session revocation failed', variant: 'error' }),
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (invitationId: string) =>
      api.post(`/admin/organizations/${org.id}/invitations/${invitationId}/revoke`, {}),
    onSuccess: () => {
      pushToast({ title: 'Pending invitation revoked', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Revoke failed', variant: 'error' }),
  });

  const ownerCount = org.members.filter((m) => m.role === 'ORG_OWNER').length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
        <span>
          Last-owner protection and anti-escalation rules are enforced server-side: the final owner cannot be demoted or removed, and role increases are issued only by organization owners via team invitations.
        </span>
      </div>

      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Organization Members ({org.members.length})
          </h3>
          <span className="text-[11px] font-mono text-[#6B7280]">{ownerCount} Owner(s)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] text-[11px] uppercase tracking-wider text-[#6B7280]">
                <th className="py-2 pr-3">User</th>
                <th className="py-2 px-3">Role</th>
                <th className="py-2 px-3">Last Login</th>
                <th className="py-2 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F0]">
              {org.members.map((m) => {
                const isLastOwner = m.role === 'ORG_OWNER' && ownerCount <= 1;
                return (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#111827]">{m.user.fullName}</p>
                      <p className="text-[11px] text-[#6B7280]">{m.user.email}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <select
                        value={m.role}
                        disabled={roleMutation.isPending || isLastOwner}
                        onChange={(e) => roleMutation.mutate({ userId: m.user.id, role: e.target.value })}
                        className="h-8 px-2 rounded-md border border-[#E5E7EB] bg-white text-xs disabled:opacity-60"
                      >
                        {ASSIGNABLE_DOWNGRADE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-[#6B7280]">
                      {m.user.lastLoginAt ? new Date(m.user.lastLoginAt).toLocaleString() : 'Never'}
                    </td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={revokeSessionsMutation.isPending}
                        onClick={() => revokeSessionsMutation.mutate(m.user.id)}
                      >
                        Revoke Sessions
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isLastOwner}
                        title={isLastOwner ? 'Last owner cannot be removed' : 'Remove member'}
                        onClick={() => setRemoveTarget(m)}
                      >
                        <UserX className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
          Team Invitations ({org.invitations.length})
        </h3>
        {org.invitations.length === 0 ? (
          <p className="text-xs text-[#6B7280] py-3">No invitations issued for this organization.</p>
        ) : (
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {org.invitations.map((inv) => (
              <div key={inv.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-[#111827]">{inv.email}</p>
                  <p className="text-[11px] text-[#6B7280]">
                    Role: {inv.role} · Expires {new Date(inv.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusIndicator status={inv.status} />
                  {inv.status === 'PENDING' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={revokeInviteMutation.isPending}
                      onClick={() => revokeInviteMutation.mutate(inv.id)}
                    >
                      <MailX className="h-3.5 w-3.5" /> Revoke
                    </Button>
                  ) : (
                    <Badge variant="neutral">{inv.status}</Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmationDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget) removeMutation.mutate(removeTarget.user.id);
        }}
        loading={removeMutation.isPending}
        title={`Remove ${removeTarget?.user.email ?? 'member'} from ${org.name}?`}
        description="Membership is revoked transactionally, stale invitations expire, and API keys authored by this user inside this organization are automatically revoked."
        confirmLabel="Remove Member"
        danger
      />
    </div>
  );
}
