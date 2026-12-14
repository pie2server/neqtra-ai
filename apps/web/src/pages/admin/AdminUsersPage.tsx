import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, KeyRound, Plus, Search, Shield, Trash2, UserCheck, UserX, Users, X } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { Drawer } from '../../components/ui/Drawer';
import { AuditTimeline, ConfirmationDialog } from '../../components/admin/AdminPrimitives';

interface AdminUserItem {
  id: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
  lastLoginAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  memberships: Array<{
    id: string;
    role: string;
    organization: { id: string; name: string; slug: string; status: string };
  }>;
}

interface TenantOption {
  id: string;
  name: string;
  slug: string;
}

const ORG_ROLES = ['ORG_OWNER', 'AGENCY_ADMIN', 'SALES_MANAGER', 'SALES_REP', 'VIEWER'] as const;

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'admins' | 'disabled'>('all');
  const [membershipUser, setMembershipUser] = useState<AdminUserItem | null>(null);
  const [inspectUserId, setInspectUserId] = useState<string | null>(null);
  const [confirmToggleAdmin, setConfirmToggleAdmin] = useState<AdminUserItem | null>(null);
  const [assignForm, setAssignForm] = useState({ organizationId: '', role: 'ORG_OWNER' });

  const userDetailQuery = useQuery({
    queryKey: ['admin-user-detail', inspectUserId],
    enabled: Boolean(inspectUserId),
    queryFn: () =>
      api.get<
        AdminUserItem & {
          emailVerified: boolean;
          activeSessionCount: number;
          adminPermissions?: string[];
          recentActivity: Array<{
            id: string;
            action: string;
            resource: string;
            createdAt: string;
            details?: unknown;
          }>;
        }
      >(`/admin/users/${inspectUserId}`),
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: (id: string) => api.post<{ revokedCount: number }>(`/admin/users/${id}/revoke-sessions`, {}),
    onSuccess: (data, id) => {
      pushToast({ title: `Revoked ${data.revokedCount} active refresh sessions`, variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin-user-detail', id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed to revoke sessions', variant: 'error' }),
  });

  const recoverMutation = useMutation({
    mutationFn: (id: string) => api.post<{ message: string }>(`/admin/users/${id}/recover`, {}),
    onSuccess: (data, id) => {
      pushToast({ title: data.message, variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin-user-detail', id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed to trigger recovery', variant: 'error' }),
  });

  const usersQuery = useQuery({
    queryKey: ['admin-users', search, filter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (filter !== 'all') qs.set('filter', filter);
      const query = qs.toString();
      return api.get<AdminUserItem[]>(`/admin/users${query ? `?${query}` : ''}`);
    },
  });

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants-options'],
    queryFn: () => api.get<TenantOption[]>('/admin/tenants'),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const updateUserMutation = useMutation({
    mutationFn: (payload: { id: string; isPlatformAdmin?: boolean; disabled?: boolean }) =>
      api.patch(`/admin/users/${payload.id}`, {
        ...(typeof payload.isPlatformAdmin === 'boolean'
          ? { isPlatformAdmin: payload.isPlatformAdmin }
          : {}),
        ...(typeof payload.disabled === 'boolean' ? { disabled: payload.disabled } : {}),
      }),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'User permissions updated', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const addMembershipMutation = useMutation({
    mutationFn: () =>
      api.post(`/admin/users/${membershipUser!.id}/memberships`, {
        organizationId: assignForm.organizationId,
        role: assignForm.role,
      }),
    onSuccess: async () => {
      await invalidate();
      const refreshed = await api.get<AdminUserItem[]>('/admin/users');
      const updated = refreshed.find((u) => u.id === membershipUser?.id) ?? null;
      setMembershipUser(updated);
      pushToast({ title: 'Organization membership saved', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Failed to assign organization',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const removeMembershipMutation = useMutation({
    mutationFn: ({ userId, orgId }: { userId: string; orgId: string }) =>
      api.delete(`/admin/users/${userId}/memberships/${orgId}`),
    onSuccess: async () => {
      await invalidate();
      const refreshed = await api.get<AdminUserItem[]>('/admin/users');
      const updated = refreshed.find((u) => u.id === membershipUser?.id) ?? null;
      setMembershipUser(updated);
      pushToast({ title: 'Membership removed', variant: 'warning' });
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Users & Access Control</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Grant or revoke Platform Super Admin privileges, manage tenant memberships/roles, and enable or disable accounts.
        </p>
      </div>

      <Card className="p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by user name or email..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(['all', 'admins', 'disabled'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize ${
                filter === f
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
              }`}
            >
              {f === 'all' ? 'All Users' : f === 'admins' ? 'Super Admins' : 'Disabled'}
            </button>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        {usersQuery.isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : !usersQuery.data?.length ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No users found"
            description="No accounts matched your current search or filter."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F8F9FB] text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Organizations & Roles</th>
                  <th className="py-3 px-4">Access</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] text-xs">
                {usersQuery.data.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  const isDisabled = Boolean(u.deletedAt);
                  return (
                    <tr key={u.id} className="hover:bg-[#FAFAFA]">
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-[#111827]">
                          {u.fullName} {isSelf && <span className="text-[#6B7280]">(You)</span>}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">{u.email}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        {u.memberships.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {u.memberships.map((m) => (
                              <Badge key={m.id} variant="neutral">
                                {m.organization.name} · {m.role}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[#9CA3AF]">No organizations</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={u.isPlatformAdmin ? 'brand' : 'neutral'}>
                            {u.isPlatformAdmin ? 'Platform Admin' : 'Standard'}
                          </Badge>
                          <Badge variant={isDisabled ? 'danger' : 'success'}>
                            {isDisabled ? 'Disabled' : 'Active'}
                          </Badge>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setInspectUserId(u.id)}
                          >
                            <Eye className="h-3.5 w-3.5" /> Inspect
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setMembershipUser(u);
                              setAssignForm({
                                organizationId: tenantsQuery.data?.[0]?.id ?? '',
                                role: 'ORG_OWNER',
                              });
                            }}
                          >
                            Orgs ({u.memberships.length})
                          </Button>
                          {!isSelf && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setConfirmToggleAdmin(u)}
                              >
                                <Shield className="h-3.5 w-3.5" />
                                {u.isPlatformAdmin ? 'Revoke Admin' : 'Make Admin'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  updateUserMutation.mutate({
                                    id: u.id,
                                    disabled: !isDisabled,
                                  })
                                }
                              >
                                {isDisabled ? (
                                  <>
                                    <UserCheck className="h-3.5 w-3.5 text-[#059669]" /> Restore
                                  </>
                                ) : (
                                  <>
                                    <UserX className="h-3.5 w-3.5 text-[#DC2626]" /> Disable
                                  </>
                                )}
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Organization Membership Modal */}
      {membershipUser && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">
                  Organization Access — {membershipUser.fullName}
                </h2>
                <p className="text-[11px] text-[#6B7280]">{membershipUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setMembershipUser(null)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              {membershipUser.memberships.map((m) => (
                <div
                  key={m.id}
                  className="p-2.5 rounded-lg border border-[#E5E7EB] flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#111827]">{m.organization.name}</p>
                    <p className="text-[11px] text-[#6B7280]">Role: {m.role}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      removeMembershipMutation.mutate({
                        userId: membershipUser.id,
                        orgId: m.organization.id,
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="border-t border-[#E5E7EB] pt-3 space-y-2.5">
              <p className="text-xs font-semibold text-[#111827]">Add or Update Membership</p>
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={assignForm.organizationId}
                  onChange={(e) => setAssignForm({ ...assignForm, organizationId: e.target.value })}
                  className="h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                >
                  {(tenantsQuery.data ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <select
                  value={assignForm.role}
                  onChange={(e) => setAssignForm({ ...assignForm, role: e.target.value })}
                  className="h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                >
                  {ORG_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  loading={addMembershipMutation.isPending}
                  disabled={!assignForm.organizationId}
                  onClick={() => addMembershipMutation.mutate()}
                >
                  <Plus className="h-3.5 w-3.5" /> Assign Role
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      <Drawer
        open={Boolean(inspectUserId)}
        onClose={() => setInspectUserId(null)}
        title={userDetailQuery.data?.fullName ?? 'User Security & Access Detail'}
        subtitle={userDetailQuery.data?.email}
        widthClass="w-full max-w-[540px]"
      >
        {userDetailQuery.data ? (
          <div className="space-y-4">
            <Card className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Platform Role</span>
                <Badge variant={userDetailQuery.data.isPlatformAdmin ? 'brand' : 'neutral'}>
                  {userDetailQuery.data.isPlatformAdmin ? 'Super Admin' : 'Standard User'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Active Refresh Sessions</span>
                <span className="font-mono font-semibold">{userDetailQuery.data.activeSessionCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Last Login</span>
                <span>
                  {userDetailQuery.data.lastLoginAt
                    ? new Date(userDetailQuery.data.lastLoginAt).toLocaleString()
                    : 'Never recorded'}
                </span>
              </div>
              {userDetailQuery.data.adminPermissions && userDetailQuery.data.isPlatformAdmin && (
                <div className="pt-2 border-t border-[#F0F0F0]">
                  <p className="text-[11px] text-[#6B7280] mb-1">Admin Scopes</p>
                  <div className="flex flex-wrap gap-1">
                    {userDetailQuery.data.adminPermissions.map((perm) => (
                      <Badge key={perm}>{perm}</Badge>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={revokeSessionsMutation.isPending}
                onClick={() => revokeSessionsMutation.mutate(userDetailQuery.data!.id)}
              >
                <KeyRound className="h-3.5 w-3.5" /> Revoke Sessions
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={recoverMutation.isPending}
                onClick={() => recoverMutation.mutate(userDetailQuery.data!.id)}
              >
                Trigger Recovery Workflow
              </Button>
            </div>

            <Card className="p-4">
              <h4 className="text-xs font-semibold text-[#141414] mb-2">Recent User Activity</h4>
              <AuditTimeline events={userDetailQuery.data.recentActivity} />
            </Card>
          </div>
        ) : null}
      </Drawer>

      <ConfirmationDialog
        open={Boolean(confirmToggleAdmin)}
        onClose={() => setConfirmToggleAdmin(null)}
        title={
          confirmToggleAdmin?.isPlatformAdmin
            ? `Revoke Super Admin from ${confirmToggleAdmin.email}?`
            : `Grant Super Admin to ${confirmToggleAdmin?.email}?`
        }
        description={
          confirmToggleAdmin?.isPlatformAdmin
            ? 'The final active Super Admin account is protected by server-side guardrails.'
            : 'Super Admin grants platform-wide administrative capabilities.'
        }
        confirmLabel={confirmToggleAdmin?.isPlatformAdmin ? 'Revoke Admin' : 'Grant Admin'}
        danger={Boolean(confirmToggleAdmin?.isPlatformAdmin)}
        loading={updateUserMutation.isPending}
        onConfirm={() => {
          if (confirmToggleAdmin) {
            updateUserMutation.mutate({
              id: confirmToggleAdmin.id,
              isPlatformAdmin: !confirmToggleAdmin.isPlatformAdmin,
            });
            setConfirmToggleAdmin(null);
          }
        }}
      />
    </div>
  );
}
