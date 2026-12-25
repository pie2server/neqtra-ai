import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Eye,
  KeyRound,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { TablePager } from '../../components/admin/AdminDataTable';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { Drawer } from '../../components/ui/Drawer';
import { AuditTimeline, ConfirmationDialog } from '../../components/admin/AdminPrimitives';

interface AdminUserItem {
  id: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
  adminPermissions?: string[];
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

const ADMIN_ROLE_PRESETS = [
  {
    id: 'super_admin',
    label: 'Super Admin',
    desc: 'Full unrestricted control over tenants, users, billing, studio & security',
    permissions: ['*'],
  },
  {
    id: 'operations_admin',
    label: 'Operations Admin',
    desc: 'Manage organizations, workspaces, AI runtime, agents, workflows & integrations',
    permissions: [
      'admin:overview:read',
      'admin:orgs:read',
      'admin:orgs:manage',
      'admin:workspaces:read',
      'admin:workspaces:manage',
      'admin:ai:read',
      'admin:ai:manage',
      'admin:operations:read',
      'admin:operations:manage',
      'admin:integrations:read',
      'admin:integrations:manage',
      'admin:support:read',
    ],
  },
  {
    id: 'billing_admin',
    label: 'Billing & Finance Admin',
    desc: 'Manage plans, subscriptions, invoices, credits & revenue telemetry',
    permissions: [
      'admin:overview:read',
      'admin:orgs:read',
      'admin:billing:read',
      'admin:billing:manage',
      'admin:ai:read',
    ],
  },
  {
    id: 'support_admin',
    label: 'Support & QA Admin',
    desc: 'Inspect organizations, users, operations & manage support escalations',
    permissions: [
      'admin:overview:read',
      'admin:orgs:read',
      'admin:users:read',
      'admin:workspaces:read',
      'admin:operations:read',
      'admin:support:read',
      'admin:support:manage',
    ],
  },
  {
    id: 'studio_admin',
    label: 'Experience Studio Admin',
    desc: 'Edit & publish brand tokens, marketing pages, app studio & media',
    permissions: [
      'admin:overview:read',
      'admin:studio:read',
      'admin:studio:write',
      'admin:studio:publish',
      'admin:media:manage',
    ],
  },
] as const;

const PERMISSION_GROUPS: Array<{ group: string; items: Array<{ key: string; label: string }> }> = [
  {
    group: 'Core & Tenants',
    items: [
      { key: 'admin:overview:read', label: 'Overview Telemetry' },
      { key: 'admin:orgs:read', label: 'View Organizations' },
      { key: 'admin:orgs:manage', label: 'Manage Organizations' },
      { key: 'admin:workspaces:read', label: 'View Workspaces' },
      { key: 'admin:workspaces:manage', label: 'Manage Workspaces' },
    ],
  },
  {
    group: 'Users & Security',
    items: [
      { key: 'admin:users:read', label: 'View Users' },
      { key: 'admin:users:manage', label: 'Manage Users & Roles' },
      { key: 'admin:security:read', label: 'View Security & Audits' },
      { key: 'admin:security:manage', label: 'Manage Security' },
      { key: 'admin:impersonate', label: 'Impersonate Tenants' },
      { key: 'admin:settings:manage', label: 'Platform Settings & Flags' },
    ],
  },
  {
    group: 'Billing & AI',
    items: [
      { key: 'admin:billing:read', label: 'View Billing & Ledger' },
      { key: 'admin:billing:manage', label: 'Manage Plans & Credits' },
      { key: 'admin:ai:read', label: 'View AI Usage' },
      { key: 'admin:ai:manage', label: 'Manage AI Providers' },
    ],
  },
  {
    group: 'Operations & Support',
    items: [
      { key: 'admin:operations:read', label: 'View Operations' },
      { key: 'admin:operations:manage', label: 'Manage Agents & Flows' },
      { key: 'admin:integrations:read', label: 'View Integrations' },
      { key: 'admin:integrations:manage', label: 'Manage Integrations' },
      { key: 'admin:support:read', label: 'View Support' },
      { key: 'admin:support:manage', label: 'Manage Support' },
    ],
  },
  {
    group: 'Experience Studio',
    items: [
      { key: 'admin:studio:read', label: 'View Studio' },
      { key: 'admin:studio:write', label: 'Edit Drafts' },
      { key: 'admin:studio:publish', label: 'Publish Live' },
      { key: 'admin:media:manage', label: 'Manage Media' },
    ],
  },
];

function summarizeAdminRole(user: AdminUserItem): string {
  if (!user.isPlatformAdmin) return 'Standard';
  const perms = user.adminPermissions ?? [];
  if (perms.includes('*') || perms.includes('admin:*')) return 'Super Admin';
  for (const preset of ADMIN_ROLE_PRESETS) {
    if (
      preset.id !== 'super_admin' &&
      preset.permissions.length === perms.length &&
      preset.permissions.every((p) => perms.includes(p))
    ) {
      return preset.label;
    }
  }
  return perms.length > 0 ? `Admin (${perms.length} perms)` : 'Admin (No perms)';
}

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'admins' | 'disabled'>('all');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, filter]);
  const [membershipUser, setMembershipUser] = useState<AdminUserItem | null>(null);
  const [inspectUserId, setInspectUserId] = useState<string | null>(null);
  /** Null while the question is closed. */
  const [resetReason, setResetReason] = useState<string | null>(null);
  useEffect(() => setResetReason(null), [inspectUserId]);
  const [confirmToggleAdmin, setConfirmToggleAdmin] = useState<AdminUserItem | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<AdminUserItem | null>(null);
  const [assignForm, setAssignForm] = useState({ organizationId: '', role: 'ORG_OWNER' });

  // Create Admin User modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: '',
    email: '',
    password: '',
    permissions: ['*'] as string[],
  });

  // Edit Admin Roles modal state
  const [roleEditUser, setRoleEditUser] = useState<AdminUserItem | null>(null);
  const [roleEditPerms, setRoleEditPerms] = useState<string[]>([]);

  const userDetailQuery = useQuery({
    queryKey: ['admin-user-detail', inspectUserId],
    enabled: Boolean(inspectUserId),
    queryFn: () =>
      api.get<
        AdminUserItem & {
          emailVerified: boolean;
          twoFactorEnabledAt: string | null;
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

  const deleteUserMutation = useMutation({
    mutationFn: (id: string) => api.delete<{ deleted: boolean; email: string }>(`/admin/users/${id}`),
    onSuccess: (res) => {
      setConfirmDeleteUser(null);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-orgs'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      pushToast({ title: `Deleted user ${res.email}`, variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Delete user failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to delete user',
        variant: 'error',
      });
    },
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
    mutationFn: (id: string) => api.post<{ message: string; resetEmailSent: boolean }>(`/admin/users/${id}/recover`, {}),
    onSuccess: (data, id) => {
      pushToast({ title: data.message, variant: data.resetEmailSent ? 'success' : 'error' });
      void queryClient.invalidateQueries({ queryKey: ['admin-user-detail', id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed to trigger recovery', variant: 'error' }),
  });

  const resetTwoFactorMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/admin/users/${id}/two-factor/reset`, { reason }),
    onSuccess: (_, { id }) => {
      setResetReason(null);
      pushToast({ title: 'Two-step sign-in turned off for this person', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin-user-detail', id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Not changed', variant: 'error' }),
  });

  const usersQuery = useQuery({
    queryKey: ['admin-users', search, filter, page],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (filter !== 'all') qs.set('filter', filter);
      qs.set('page', String(page));
      qs.set('limit', '50');
      return api.getPage<AdminUserItem>(`/admin/users?${qs.toString()}`);
    },
  });

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants-options'],
    queryFn: () => api.get<TenantOption[]>('/admin/tenants?limit=500'),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const updateUserMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      isPlatformAdmin?: boolean;
      adminPermissions?: string[];
      disabled?: boolean;
    }) =>
      api.patch(`/admin/users/${payload.id}`, {
        ...(typeof payload.isPlatformAdmin === 'boolean'
          ? { isPlatformAdmin: payload.isPlatformAdmin }
          : {}),
        ...(Array.isArray(payload.adminPermissions)
          ? { adminPermissions: payload.adminPermissions }
          : {}),
        ...(typeof payload.disabled === 'boolean' ? { disabled: payload.disabled } : {}),
      }),
    onSuccess: () => {
      invalidate();
      setRoleEditUser(null);
      pushToast({ title: 'User permissions updated', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const createAdminMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/users', {
        fullName: createForm.fullName.trim(),
        email: createForm.email.trim(),
        password: createForm.password,
        isPlatformAdmin: true,
        adminPermissions: createForm.permissions,
      }),
    onSuccess: () => {
      invalidate();
      setCreateOpen(false);
      setCreateForm({ fullName: '', email: '', password: '', permissions: ['*'] });
      pushToast({ title: 'Admin user created', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Failed to create admin user',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const togglePermInList = (list: string[], perm: string): string[] => {
    if (perm === '*') {
      return list.includes('*') ? [] : ['*'];
    }
    const withoutWildcard = list.filter((p) => p !== '*' && p !== 'admin:*');
    return withoutWildcard.includes(perm)
      ? withoutWildcard.filter((p) => p !== perm)
      : [...withoutWildcard, perm];
  };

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
      <div
        data-corbel-hero=""
        className="rounded-[22px] text-white p-5 sm:p-6 border border-white/15 shadow-[0_18px_36px_-22px_rgba(15,35,50,0.45)] flex flex-wrap items-center justify-between gap-4"
        style={{
          background:
            'var(--admin-banner-bg, linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%))',
        }}
      >
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/12 border border-white/20 text-[10.5px] font-semibold text-white/95 mb-2">
            <Shield className="h-3 w-3" /> Role-Based Access Control
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-tight">
            Users &amp; Access Control
          </h1>
          <p className="text-xs text-white/75 mt-1">
            Create isolated Platform Admin accounts, assign granular admin roles, and manage customer organization memberships.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setCreateForm({ fullName: '', email: '', password: '', permissions: ['*'] });
            setCreateOpen(true);
          }}
          className="bg-white hover:bg-white/90 text-[#14202a] font-semibold border-0 rounded-full px-4 h-9 shadow-sm"
        >
          <UserPlus className="h-4 w-4" /> Create Admin User
        </Button>
      </div>

      <Card className="p-3.5 rounded-[22px] bg-white/80 backdrop-blur-md border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.18)] flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-[var(--cb-faint,#5f6d78)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by user name or email..."
            className="w-full h-9 pl-9 pr-3.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/75 text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#5f6d78)] focus:bg-white focus:outline-none"
          />
        </div>
        <div className="inline-flex items-center p-1 rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] border border-[var(--cb-line,rgba(20,32,42,0.09))] gap-0.5">
          {(['all', 'admins', 'disabled'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                filter === f
                  ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                  : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
              }`}
            >
              {f === 'all' ? 'All Users' : f === 'admins' ? 'Platform Admins' : 'Disabled'}
            </button>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden rounded-[22px] bg-white/80 backdrop-blur-md border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)]">
        {usersQuery.isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : !usersQuery.data?.data.length ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No users found"
            description="No accounts matched your current search or filter."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.04))] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--cb-muted,#4c5a65)]">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Organizations &amp; Roles</th>
                  <th className="py-3 px-4">Access</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cb-line,rgba(20,32,42,0.07))] text-xs">
                {usersQuery.data.data.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  const isDisabled = Boolean(u.deletedAt);
                  const initials = (u.fullName || u.email || 'U')
                    .split(/\s+/)
                    .map((p) => p[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase();
                  return (
                    <tr key={u.id} className="hover:bg-white/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`h-8 w-8 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                              u.isPlatformAdmin
                                ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                                : 'bg-[var(--cb-well,rgba(20,32,42,0.06))] text-[var(--cb-text,#14202a)] ring-1 ring-[var(--cb-line,rgba(20,32,42,0.09))]'
                            }`}
                          >
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--cb-text,#14202a)]">
                              {u.fullName} {isSelf && <span className="text-[var(--cb-primary-ink,#1d5578)] font-medium">(You)</span>}
                            </p>
                            <p className="text-[11px] text-[var(--cb-faint,#5f6d78)]">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {u.isPlatformAdmin && u.memberships.length === 0 ? (
                          <span className="text-[11px] font-medium text-[#059669]">
                            Platform-only (Isolated)
                          </span>
                        ) : u.memberships.length ? (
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
                          <Badge
                            variant={u.isPlatformAdmin ? 'brand' : 'neutral'}
                            className="whitespace-nowrap"
                          >
                            {summarizeAdminRole(u)}
                          </Badge>
                          <Badge
                            variant={isDisabled ? 'danger' : 'success'}
                            className="whitespace-nowrap"
                          >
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
                          {!u.isPlatformAdmin && (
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
                          )}
                          {!isSelf && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setRoleEditUser(u);
                                  setRoleEditPerms(
                                    u.isPlatformAdmin && u.adminPermissions?.length
                                      ? [...u.adminPermissions]
                                      : ['admin:overview:read']
                                  );
                                }}
                              >
                                <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" />
                                Admin Roles
                              </Button>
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
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Permanently delete user"
                                className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                onClick={() => setConfirmDeleteUser(u)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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
        {usersQuery.data && (
          <TablePager
            page={page}
            totalPages={usersQuery.data.meta.totalPages}
            total={usersQuery.data.meta.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      {/* Create Admin User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-center p-4 overflow-y-auto">
          <Card className="w-full max-w-2xl p-5 sm:p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-bold text-[#111827]">
                  Create Admin User
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Provision an isolated platform administrator and assign a role preset or custom permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-[#6B7280] hover:text-[#111827] p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#374151]">Full Name</label>
                <input
                  type="text"
                  value={createForm.fullName}
                  onChange={(e) => setCreateForm((f) => ({ ...f, fullName: e.target.value }))}
                  placeholder="Alex Morgan"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#10B981]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#374151]">Email</label>
                <input
                  type="email"
                  value={createForm.email}
                  onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="ops-admin@neqtra.ai"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#10B981]"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-xs font-semibold text-[#374151]">Password</label>
                <input
                  type="password"
                  value={createForm.password}
                  onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="At least 8 characters"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#10B981]"
                />
              </div>
            </div>

            {/* Role Presets */}
            <div className="space-y-2 pt-2 border-t border-[#E5E7EB]">
              <p className="text-xs font-semibold text-[#111827]">1. Choose an Admin Role Preset</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ADMIN_ROLE_PRESETS.map((preset) => {
                  const selected =
                    preset.permissions.length === createForm.permissions.length &&
                    preset.permissions.every((p) => createForm.permissions.includes(p));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setCreateForm((f) => ({ ...f, permissions: [...preset.permissions] }))
                      }
                      className={`text-left rounded-xl border p-3 transition-all ${
                        selected
                          ? 'border-[#10B981] bg-[#ECFDF5]/60 ring-1 ring-[#10B981]/30'
                          : 'border-[#E5E7EB] bg-white hover:border-[#CBD5E1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#111827]">{preset.label}</span>
                        {selected && <Check className="h-3.5 w-3.5 text-[#059669]" />}
                      </div>
                      <p className="text-[11px] text-[#6B7280] mt-0.5 leading-snug">{preset.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Granular Permissions */}
            <div className="space-y-2.5 pt-2 border-t border-[#E5E7EB]">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#111827]">
                  2. Fine-Tune Permissions ({createForm.permissions.includes('*') ? 'All (*)' : createForm.permissions.length})
                </p>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#059669] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createForm.permissions.includes('*')}
                    onChange={() =>
                      setCreateForm((f) => ({
                        ...f,
                        permissions: togglePermInList(f.permissions, '*'),
                      }))
                    }
                    className="accent-[#059669]"
                  />
                  Full Super Admin (*)
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PERMISSION_GROUPS.map((g) => (
                  <div key={g.group} className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                      {g.group}
                    </p>
                    {g.items.map((item) => {
                      const checked =
                        createForm.permissions.includes('*') ||
                        createForm.permissions.includes(item.key);
                      return (
                        <label
                          key={item.key}
                          className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setCreateForm((f) => ({
                                ...f,
                                permissions: togglePermInList(f.permissions, item.key),
                              }))
                            }
                            className="accent-[#059669]"
                          />
                          <span>{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E5E7EB]">
              <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={createAdminMutation.isPending}
                disabled={
                  createForm.fullName.trim().length < 2 ||
                  !createForm.email.includes('@') ||
                  createForm.password.length < 8 ||
                  createForm.permissions.length === 0
                }
                onClick={() => createAdminMutation.mutate()}
                className="bg-[#059669] hover:bg-[#047857] text-white"
              >
                <UserPlus className="h-3.5 w-3.5" /> Create Admin User
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Edit Admin Roles & Permissions Modal */}
      {roleEditUser && (
        <div className="fixed inset-0 z-50 bg-[#111827]/40 flex items-center justify-center p-4 overflow-y-auto">
          <Card className="w-full max-w-2xl p-5 sm:p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-bold text-[#111827]">
                  Admin Roles &amp; Permissions — {roleEditUser.fullName}
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">{roleEditUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setRoleEditUser(null)}
                className="text-[#6B7280] hover:text-[#111827] p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ADMIN_ROLE_PRESETS.map((preset) => {
                const selected =
                  preset.permissions.length === roleEditPerms.length &&
                  preset.permissions.every((p) => roleEditPerms.includes(p));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setRoleEditPerms([...preset.permissions])}
                    className={`text-left rounded-xl border p-3 transition-all ${
                      selected
                        ? 'border-[#10B981] bg-[#ECFDF5]/60 ring-1 ring-[#10B981]/30'
                        : 'border-[#E5E7EB] bg-white hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#111827]">{preset.label}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-[#059669]" />}
                    </div>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 leading-snug">{preset.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#E5E7EB]">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#111827]">
                  Granular Permissions ({roleEditPerms.includes('*') ? 'All (*)' : roleEditPerms.length})
                </p>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#059669] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={roleEditPerms.includes('*')}
                    onChange={() => setRoleEditPerms((prev) => togglePermInList(prev, '*'))}
                    className="accent-[#059669]"
                  />
                  Full Super Admin (*)
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PERMISSION_GROUPS.map((g) => (
                  <div key={g.group} className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                      {g.group}
                    </p>
                    {g.items.map((item) => {
                      const checked =
                        roleEditPerms.includes('*') || roleEditPerms.includes(item.key);
                      return (
                        <label
                          key={item.key}
                          className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setRoleEditPerms((prev) => togglePermInList(prev, item.key))
                            }
                            className="accent-[#059669]"
                          />
                          <span>{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E5E7EB]">
              <Button variant="secondary" size="sm" onClick={() => setRoleEditUser(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={updateUserMutation.isPending}
                disabled={roleEditPerms.length === 0}
                onClick={() =>
                  updateUserMutation.mutate({
                    id: roleEditUser.id,
                    isPlatformAdmin: true,
                    adminPermissions: roleEditPerms,
                  })
                }
                className="bg-[#059669] hover:bg-[#047857] text-white"
              >
                Save Admin Roles
              </Button>
            </div>
          </Card>
        </div>
      )}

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
                <span className="text-[#6B7280]">Two-step sign-in</span>
                <Badge variant={userDetailQuery.data.twoFactorEnabledAt ? 'success' : 'neutral'}>
                  {userDetailQuery.data.twoFactorEnabledAt ? 'On' : 'Off'}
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
              {userDetailQuery.data.twoFactorEnabledAt && userDetailQuery.data.id !== currentUser?.id && (
                <Button size="sm" variant="secondary" onClick={() => setResetReason('')}>
                  Turn off two-step sign-in
                </Button>
              )}
            </div>

            {resetReason !== null && (
              <Card className="p-4 space-y-3">
                <p className="text-xs text-[#374151]">
                  Only for someone who lost their phone and recovery codes. First make sure it is really them, for
                  example on a call. They are signed out everywhere and get an email.
                </p>
                <Input
                  label="How did you check who it is?"
                  autoFocus
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={resetReason.trim().length < 4}
                    loading={resetTwoFactorMutation.isPending}
                    onClick={() => resetTwoFactorMutation.mutate({ id: userDetailQuery.data!.id, reason: resetReason })}
                  >
                    Turn it off
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setResetReason(null)}>
                    Cancel
                  </Button>
                </div>
              </Card>
            )}

            <Card className="p-4">
              <h4 className="text-xs font-semibold text-[#111827] mb-2">Recent User Activity</h4>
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

      <ConfirmationDialog
        open={Boolean(confirmDeleteUser)}
        onClose={() => setConfirmDeleteUser(null)}
        title={`Delete ${confirmDeleteUser?.fullName ?? 'User'} Permanently?`}
        description={`This permanently removes ${confirmDeleteUser?.email ?? 'this user'} and all their organization memberships and active sessions. This cannot be undone.`}
        confirmLabel="Delete User Permanently"
        danger
        requireTypedConfirm={confirmDeleteUser?.email}
        loading={deleteUserMutation.isPending}
        onConfirm={() => {
          if (confirmDeleteUser) {
            deleteUserMutation.mutate(confirmDeleteUser.id);
          }
        }}
      />
    </div>
  );
}
