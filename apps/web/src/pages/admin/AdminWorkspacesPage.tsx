import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { Input } from '../../components/ui/Input';
import { FilterBar, StatusIndicator } from '../../components/admin/AdminPrimitives';
import { AdminDataTable, type AdminColumn } from '../../components/admin/AdminDataTable';

interface AdminWorkspaceRow {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  createdAt: string;
  organization: {
    id: string;
    name: string;
    slug: string;
    status: string;
    subscription?: { status: string; creditsRemaining: number } | null;
    members?: Array<{ user: { email: string; fullName: string } }>;
    _count: { members: number };
  };
  _count: {
    leads: number;
    contacts: number;
    agents: number;
    workflows: number;
    integrations: number;
  };
}

export function AdminWorkspacesPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AdminWorkspaceRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editTz, setEditTz] = useState('');

  const query = useQuery({
    queryKey: ['admin-workspaces', search],
    queryFn: () =>
      api.get<AdminWorkspaceRow[]>(
        `/admin/workspaces?search=${encodeURIComponent(search)}&limit=50`
      ),
  });

  const patchMutation = useMutation({
    mutationFn: (id: string) =>
      api.patch(`/admin/workspaces/${id}`, { name: editName, timezone: editTz }),
    onSuccess: () => {
      pushToast({ title: 'Workspace metadata updated', variant: 'success' });
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['admin-workspaces'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Update failed', variant: 'error' }),
  });

  const columns: AdminColumn<AdminWorkspaceRow>[] = [
    {
      key: 'name',
      header: 'Workspace',
      render: (w) => (
        <div>
          <p className="font-semibold text-[#111827]">{w.name}</p>
          <p className="text-[11px] font-mono text-[#6B7280]">{w.slug}</p>
        </div>
      ),
    },
    {
      key: 'org',
      header: 'Parent Organization',
      render: (w) => (
        <div>
          <p className="font-medium text-[#111827]">{w.organization.name}</p>
          <p className="text-[11px] text-[#6B7280]">
            {w.organization.members?.[0]?.user.email ?? '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'timezone',
      header: 'Timezone',
      render: (w) => <Badge variant="neutral">{w.timezone}</Badge>,
    },
    {
      key: 'crm',
      header: 'CRM / Ops',
      render: (w) => (
        <span className="text-xs text-[#6B7280] tabular-nums">
          {w._count.leads} leads · {w._count.contacts} contacts · {w._count.agents} agents ·{' '}
          {w._count.workflows} flows · {w._count.integrations} int
        </span>
      ),
    },
    {
      key: 'credits',
      header: 'Org Credits',
      render: (w) => (
        <span className="font-mono text-xs tabular-nums">
          {w.organization.subscription?.creditsRemaining?.toLocaleString() ?? '0'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Org Status',
      align: 'right',
      render: (w) => <StatusIndicator status={w.organization.status} />,
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Workspace Administration</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Inspect multi-tenant workspaces, IANA timezones, resource utilization, and parent organization health.
        </p>
      </div>

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search workspace or parent organization..."
      />

      <AdminDataTable
        columns={columns}
        rows={query.data ?? []}
        rowKey={(w) => w.id}
        loading={query.isLoading}
        error={
          query.isError
            ? query.error instanceof ApiClientError
              ? query.error.message
              : 'Failed to load workspaces'
            : null
        }
        onRetry={() => query.refetch()}
        emptyIcon={<Layers className="h-5 w-5" />}
        emptyTitle="No workspaces found"
        onRowClick={(w) => {
          setSelected(w);
          setEditName(w.name);
          setEditTz(w.timezone);
        }}
      />

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name}
        subtitle={selected ? `${selected.organization.name} · ${selected.timezone}` : undefined}
      >
        {selected && (
          <div className="space-y-4">
            <Card className="p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-[#6B7280]">Members (Org)</p>
                <p className="font-bold text-sm mt-0.5">{selected.organization._count.members}</p>
              </div>
              <div>
                <p className="text-[#6B7280]">Leads / Contacts</p>
                <p className="font-bold text-sm mt-0.5">
                  {selected._count.leads} / {selected._count.contacts}
                </p>
              </div>
              <div>
                <p className="text-[#6B7280]">Active Agents</p>
                <p className="font-bold text-sm mt-0.5">{selected._count.agents}</p>
              </div>
              <div>
                <p className="text-[#6B7280]">Workflows / Integrations</p>
                <p className="font-bold text-sm mt-0.5">
                  {selected._count.workflows} / {selected._count.integrations}
                </p>
              </div>
            </Card>

            <Card className="p-4 space-y-3">
              <h4 className="text-xs font-semibold text-[#111827]">Edit Workspace Metadata</h4>
              <Input
                label="Workspace Name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
              <Input
                label="IANA Timezone (e.g. America/New_York, Asia/Kolkata, UTC)"
                value={editTz}
                onChange={(e) => setEditTz(e.target.value)}
              />
              <Button
                size="sm"
                loading={patchMutation.isPending}
                onClick={() => patchMutation.mutate(selected.id)}
              >
                Save Changes
              </Button>
            </Card>
          </div>
        )}
      </Drawer>
    </div>
  );
}
