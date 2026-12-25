import { useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Building2, Layers, Users } from 'lucide-react';
import { hasPermission, type AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { AiProvidersCard, AiUsageCard } from '../../components/settings/AiCards';
import { ReplyRulesCard } from '../../components/settings/ReplyRulesCard';
import { ChangePasswordCard } from '../../components/settings/ChangePasswordCard';
import { FormAlert, SessionsCard, TwoFactorCard } from '../../components/settings/SecurityCards';
import { ActivityCard, OwnerCard, RequireTwoFactorCard } from '../../components/settings/OrganizationCards';
import { ProfileCard } from '../../components/ProfileCard';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton, Tabs } from '../../components/ui/Primitives';

interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  defaultLanguage: string;
  _count: { leads: number; conversations: number; agents: number };
}

interface MemberRow {
  id: string;
  role: string;
  joinedAt: string;
  user: { id: string; email: string; fullName: string; lastLoginAt: string | null };
}

function WorkspaceItem({ ws, mayEdit, onSaved }: { ws: WorkspaceRow; mayEdit: boolean; onSaved: () => Promise<void> }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(ws.name);
  const [timezone, setTimezone] = useState(ws.timezone);
  const mutation = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.patch(`/workspaces/${ws.id}`, { name, timezone }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['workspaces'] }), onSaved()]);
      setEditing(false);
    },
  });

  if (editing) {
    return (
      <form
        className="p-3.5 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <FormAlert error={mutation.error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Workspace name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Timezone" hint="For example Asia/Kolkata" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button size="sm" type="submit" loading={mutation.isPending} disabled={name.trim().length < 2 || !timezone.trim()}>
            Save
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="p-3.5 flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-[#111827]">{ws.name}</p>
        <p className="text-xs text-[#6B7280] font-mono">
          {ws.slug} · {ws.timezone}
        </p>
      </div>
      <div className="flex items-center gap-2 text-xs text-[#6B7280]">
        <span>{ws._count.leads} leads</span>
        <span>·</span>
        <span>{ws._count.agents} agents</span>
        {mayEdit && (
          <Button size="sm" variant="ghost" aria-label={`Edit ${ws.name}`} onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
      </div>
    </div>
  );
}

const TABS = [
  { id: 'general', label: 'General' },
  { id: 'security', label: 'Security' },
  { id: 'activity', label: 'Activity' },
  { id: 'replies', label: 'Reply rules' },
  { id: 'usage', label: 'AI usage' },
  { id: 'ai', label: 'Connected AI' },
] as const;

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, activeOrgId, setUser } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);
  const { impersonation } = useAuthStore();
  const mayManage = Boolean(activeOrg && !impersonation && hasPermission(activeOrg.role, 'org:write'));
  const tabs = TABS.filter((t) => (t.id === 'security' ? !impersonation : t.id !== 'activity' || mayManage));
  const tab = tabs.find((t) => t.id === searchParams.get('tab'))?.id ?? 'general';
  const [orgName, setOrgName] = useState(activeOrg?.name ?? '');
  const [newWsName, setNewWsName] = useState('');
  const [newWsTz, setNewWsTz] = useState('UTC');

  const workspacesQuery = useQuery({
    queryKey: ['workspaces', activeOrgId],
    queryFn: () => api.get<WorkspaceRow[]>('/workspaces'),
    enabled: Boolean(activeOrgId),
  });

  const membersQuery = useQuery({
    queryKey: ['org-members', activeOrgId],
    queryFn: () => api.get<MemberRow[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId),
  });

  const refreshProfile = async () => {
    const res = await api.get<{ user: AuthUserDTO }>('/auth/me');
    setUser(res.user);
  };

  const updateOrgMutation = useMutation({
    mutationFn: () => api.patch(`/organizations/${activeOrgId}`, { name: orgName }),
    onSuccess: async () => {
      await refreshProfile();
      pushToast({ title: 'Organization updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to update organization',
        variant: 'error',
      });
    },
  });

  const createWorkspaceMutation = useMutation({
    mutationFn: () => api.post('/workspaces', { name: newWsName, timezone: newWsTz }),
    onSuccess: async () => {
      setNewWsName('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspaces', activeOrgId] }),
        refreshProfile(),
      ]);
      pushToast({ title: 'Workspace created', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not create workspace',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">
          Organization & Workspace Settings
        </h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Manage tenant profile, multi-client workspaces, and role assignments.
        </p>
      </div>

      <Tabs
        items={tabs}
        value={tab}
        onChange={(id) => setSearchParams(id === 'general' ? {} : { tab: id }, { replace: true })}
      />

      {tab === 'security' && (
        <>
          <TwoFactorCard />
          <ChangePasswordCard />
          <SessionsCard />
          {activeOrg && mayManage && <RequireTwoFactorCard org={activeOrg} />}
        </>
      )}
      {tab === 'activity' && activeOrg && <ActivityCard key={activeOrg.id} orgId={activeOrg.id} />}
      {tab === 'replies' && <ReplyRulesCard />}
      {tab === 'usage' && <AiUsageCard />}
      {tab === 'ai' && <AiProvidersCard />}
      {tab === 'general' && (
        <>
          <ProfileCard />

          {/* Organization Settings */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#4B5563]" />
              <h2 className="text-sm font-semibold text-[#111827]">Organization Profile</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <Input
                label="Organization Name"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
              />
              <div>
                <Button
                  loading={updateOrgMutation.isPending}
                  onClick={() => updateOrgMutation.mutate()}
                  disabled={!orgName.trim() || orgName === activeOrg?.name}
                >
                  Save Changes
                </Button>
              </div>
            </div>
          </Card>

          {/* Workspaces */}
          <Card className="p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#4B5563]" />
                <h2 className="text-sm font-semibold text-[#111827]">Workspaces</h2>
              </div>
              <Badge variant="neutral">{workspacesQuery.data?.length ?? 0} total</Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end p-4 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB]">
              <Input
                label="New Workspace Name"
                placeholder="Enterprise Client A"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
              />
              <Input
                label="Timezone"
                placeholder="UTC"
                value={newWsTz}
                onChange={(e) => setNewWsTz(e.target.value)}
              />
              <Button
                loading={createWorkspaceMutation.isPending}
                onClick={() => createWorkspaceMutation.mutate()}
                disabled={newWsName.trim().length < 2}
              >
                <Plus className="h-3.5 w-3.5" /> Create Workspace
              </Button>
            </div>

            {workspacesQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
                {workspacesQuery.data?.map((ws) => (
                  <WorkspaceItem key={ws.id} ws={ws} mayEdit={mayManage} onSaved={refreshProfile} />
                ))}
              </div>
            )}
          </Card>

          {/* Organization Members */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#4B5563]" />
              <h2 className="text-sm font-semibold text-[#111827]">Team Members</h2>
            </div>
            {membersQuery.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : (
              <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
                {membersQuery.data?.map((m) => (
                  <div key={m.id} className="p-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#111827]">{m.user.fullName}</p>
                      <p className="text-xs text-[#6B7280]">{m.user.email}</p>
                    </div>
                    <Badge variant="brand">{m.role.replace('_', ' ')}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {activeOrg?.role === 'ORG_OWNER' && !impersonation && <OwnerCard org={activeOrg} />}
        </>
      )}
    </div>
  );
}
