import { useState } from 'react';
import { hasPermission } from '@neqtra/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Trash2, Copy, Check } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { ConfirmationDialog, ContactAvatar } from '../../components/sales/SalesPrimitives';

const ROLES = [
  'ORG_OWNER',
  'AGENCY_ADMIN',
  'SALES_MANAGER',
  'SALES_REP',
  'VIEWER',
];

interface TeamResponse {
  members: Array<{
    id: string;
    role: string;
    joinedAt: string;
    user: { id: string; email: string; fullName: string; lastLoginAt: string | null };
    workload: { assignedLeads: number; openConversations: number };
  }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    expiresAt: string;
  }>;
}

const inviteLink = (token: string) => `${window.location.origin}/invite?token=${token}`;

export function TeamPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, user } = useAuthStore();
  const myRole = user?.organizations.find((o) => o.id === activeOrgId)?.role;
  const canManage = Boolean(myRole && hasPermission(myRole, 'org:members:manage'));
  const pushToast = useToastStore((s) => s.push);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('SALES_REP');
  const [lastToken, setLastToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null);

  const revokeInviteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/team/invitations/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team', activeOrgId] });
      pushToast({ title: 'Invitation revoked', variant: 'success' });
    },
    onError: (err) =>
      pushToast({ title: 'Could not revoke the invitation', description: err instanceof Error ? err.message : undefined, variant: 'error' }),
  });

  const teamQuery = useQuery({
    queryKey: ['team', activeOrgId],
    queryFn: () => api.get<TeamResponse>('/team'),
    enabled: Boolean(activeOrgId),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      api.post<{ inviteToken: string }>('/team/invitations', {
        email: inviteEmail,
        role: inviteRole,
      }),
    onSuccess: (res) => {
      setInviteEmail('');
      setLastToken(res.inviteToken);
      queryClient.invalidateQueries({ queryKey: ['team', activeOrgId] });
      pushToast({ title: 'Team invitation created', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Invitation failed',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: string }) =>
      api.patch(`/team/members/${memberId}`, { role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team', activeOrgId] });
      pushToast({ title: 'Member role updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Role update failed',
        description: err instanceof ApiClientError ? err.message : 'Permission denied',
        variant: 'error',
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (memberId: string) => api.delete(`/team/members/${memberId}`),
    onSuccess: () => {
      setRemoveMemberId(null);
      queryClient.invalidateQueries({ queryKey: ['team', activeOrgId] });
      pushToast({ title: 'Member removed', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Remove failed',
        description: err instanceof ApiClientError ? err.message : 'Permission denied',
        variant: 'error',
      });
    },
  });

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-xl font-display font-bold text-ink">Team Management</h1>
        <p className="text-xs text-ink3 mt-0.5">
          Invite sales representatives, assign RBAC roles, and monitor live workload across leads
          and conversations.
        </p>
      </div>

      {/* Invite Form */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-ink2" />
          <h2 className="text-sm font-semibold text-ink">Invite Team Member</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <Input
            label="Work Email"
            type="email"
            placeholder="rep@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <div>
            <label className="block text-xs font-medium text-ink2 mb-1.5">Role</label>
            <select
              aria-label="Role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
              className="w-full h-9 rounded-lg border border-line bg-surface px-3 text-xs font-medium"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <Button
            loading={inviteMutation.isPending}
            disabled={!inviteEmail.includes('@')}
            onClick={() => inviteMutation.mutate()}
          >
            Create Invitation
          </Button>
        </div>

        {lastToken && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-emerald-800">
                Invitation link (shown once, valid 7 days). Send it to the invitee:
              </p>
              <p className="text-xs font-mono text-emerald-700 truncate mt-0.5">{inviteLink(lastToken)}</p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                navigator.clipboard.writeText(inviteLink(lastToken));
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="sr-only">{copied ? 'Copied' : 'Copy invitation link'}</span>
            </Button>
          </div>
        )}
      </Card>

      {/* Members & Workload */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Organization Members</h2>
          <Badge variant="neutral">{teamQuery.data?.members.length ?? 0} members</Badge>
        </div>

        {teamQuery.isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          <div className="divide-y divide-line">
            {teamQuery.data?.members.map((m) => {
              const owners = teamQuery.data!.members.filter((x) => x.role === 'ORG_OWNER').length;
              // D24: the server refuses removing or demoting the last owner; don't offer it.
              const lastOwnerSelf = m.user.id === user?.id && m.role === 'ORG_OWNER' && owners <= 1;
              const locked = !canManage || lastOwnerSelf;
              return (
              <div
                key={m.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <ContactAvatar firstName={m.user.fullName} />
                  <div>
                    <p className="text-sm font-semibold text-ink">{m.user.fullName}</p>
                    <p className="text-xs text-ink3">{m.user.email}</p>
                  </div>
                </div>

                <div className="flex items-center gap-4 flex-wrap">
                  <div className="text-xs text-ink2 tabular-nums">
                    <span className="font-semibold text-ink">
                      {m.workload.assignedLeads}
                    </span>{' '}
                    leads ·{' '}
                    <span className="font-semibold text-ink">
                      {m.workload.openConversations}
                    </span>{' '}
                    open threads
                  </div>

                  <select
                    aria-label={`Role for ${m.user.fullName}`}
                    value={m.role}
                    disabled={locked}
                    title={lastOwnerSelf ? 'You are the only owner. Make someone else an owner first.' : undefined}
                    onChange={(e) => roleMutation.mutate({ memberId: m.id, role: e.target.value })}
                    className="h-8 rounded-lg border border-line bg-surface px-2 text-xs font-medium"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r.replace('_', ' ')}
                      </option>
                    ))}
                  </select>

                  {!locked && (
                    <button
                      onClick={() => setRemoveMemberId(m.id)}
                      className="p-1.5 text-ink3 hover:text-red-600"
                      aria-label={`Remove ${m.user.fullName}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Pending Invitations */}
      {teamQuery.data && teamQuery.data.invitations.length > 0 && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Pending Invitations</h2>
          <div className="divide-y divide-line border border-line rounded-lg">
            {teamQuery.data.invitations.map((inv) => (
              <div key={inv.id} className="p-3 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-ink">{inv.email}</p>
                  <p className="text-ink3">
                    Expires {new Date(inv.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="warning">{inv.role.replace('_', ' ')}</Badge>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={revokeInviteMutation.isPending && revokeInviteMutation.variables === inv.id}
                      onClick={() => revokeInviteMutation.mutate(inv.id)}
                      aria-label={`Revoke invitation for ${inv.email}`}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <ConfirmationDialog
        open={Boolean(removeMemberId)}
        title="Remove Team Member"
        description="This user will immediately lose access to all workspaces in this organization."
        confirmLabel="Remove"
        danger
        loading={removeMutation.isPending}
        onCancel={() => setRemoveMemberId(null)}
        onConfirm={() => removeMemberId && removeMutation.mutate(removeMemberId)}
      />
    </div>
  );
}
