import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, Layers, Palette, Plug, Sliders, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { useAdminContextStore } from '../../store/adminContext';
import { Badge } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { AdminDataTable } from '../../components/admin/AdminDataTable';
import { ErrorState, LoadingSkeleton, StatusIndicator } from '../../components/admin/AdminPrimitives';
import type { TenantDetailDTO } from '../../components/admin/tenant/types';
import { TenantOverviewSection } from '../../components/admin/tenant/TenantOverviewSection';
import { TenantUsersSection } from '../../components/admin/tenant/TenantUsersSection';
import { TenantExperienceSection } from '../../components/admin/tenant/TenantExperienceSection';
import { TenantProductSection } from '../../components/admin/tenant/TenantProductSection';
import { TenantIntegrationsSection } from '../../components/admin/tenant/TenantIntegrationsSection';
import { TenantOperationsSection } from '../../components/admin/tenant/TenantOperationsSection';

interface OrgDirectoryRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  billingEmail: string | null;
  createdAt: string;
  subscription?: {
    status: string;
    creditsRemaining: number;
    plan: { id: string; code: string; name: string };
  } | null;
  _count: { members: number; workspaces: number };
}

export function AdminTenantControlPage() {
  const { orgId, section } = useParams<{ orgId?: string; section?: string }>();
  const navigate = useNavigate();
  const { setSelectedTenantOrg } = useAdminContextStore();
  const activeSection = section ?? 'overview';

  const [page, setPage] = useState(1);
  const listQuery = useQuery({
    queryKey: ['admin-tenant-directory', page],
    queryFn: () => api.getPage<OrgDirectoryRow>(`/admin/organizations?limit=50&page=${page}`),
    placeholderData: keepPreviousData,
  });

  const detailQuery = useQuery({
    queryKey: ['admin-tenant-detail', orgId],
    queryFn: () => api.get<TenantDetailDTO>(`/admin/organizations/${orgId}`),
    enabled: Boolean(orgId),
  });

  useEffect(() => {
    if (detailQuery.data) {
      setSelectedTenantOrg({ id: detailQuery.data.id, name: detailQuery.data.name });
    }
  }, [detailQuery.data, setSelectedTenantOrg]);

  if (!orgId) {
    return (
      <div className="space-y-5">
        <div
          data-corbel-hero=""
          className="rounded-[22px] text-white p-5 sm:p-6 border border-white/15 shadow-[0_18px_36px_-22px_rgba(15,35,50,0.45)]"
          style={{
            background:
              'var(--admin-banner-bg, linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%))',
          }}
        >
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/12 border border-white/20 text-[10.5px] font-semibold text-white/95 mb-2">
            <Building2 className="h-3 w-3" /> Isolated Tenant Operations
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-tight">Tenant Control</h1>
          <p className="text-xs text-white/75 mt-1 max-w-2xl">
            Select a customer organization to manage its environment, memberships, entitlements, integrations, and branded experience in strict isolation.
          </p>
        </div>

        <AdminDataTable
          rows={listQuery.data?.data ?? []}
          rowKey={(r) => r.id}
          page={page}
          totalPages={listQuery.data?.meta.totalPages}
          total={listQuery.data?.meta.total}
          onPageChange={setPage}
          loading={listQuery.isLoading}
          error={listQuery.error instanceof Error ? listQuery.error.message : null}
          onRetry={() => void listQuery.refetch()}
          onRowClick={(r) => {
            setSelectedTenantOrg({ id: r.id, name: r.name });
            navigate(`/admin/tenant/${r.id}/overview`);
          }}
          emptyIcon={<Building2 className="h-5 w-5" />}
          emptyTitle="No customer organizations yet"
          columns={[
            {
              key: 'name',
              header: 'Organization',
              render: (r) => (
                <div>
                  <p className="font-semibold text-[#111827]">{r.name}</p>
                  <p className="text-[11px] font-mono text-[#6B7280]">{r.slug}</p>
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => <StatusIndicator status={r.status} />,
            },
            {
              key: 'plan',
              header: 'Plan',
              render: (r) => (
                <Badge variant="neutral">{r.subscription?.plan.name ?? 'No Active Plan'}</Badge>
              ),
            },
            {
              key: 'counts',
              header: 'Members / Workspaces',
              render: (r) => (
                <span className="text-xs font-mono text-[#374151]">
                  {r._count.members} users · {r._count.workspaces} ws
                </span>
              ),
            },
            {
              key: 'action',
              header: 'Control Plane',
              align: 'right',
              render: (r) => (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedTenantOrg({ id: r.id, name: r.name });
                    navigate(`/admin/tenant/${r.id}/overview`);
                  }}
                >
                  Open Environment
                </Button>
              ),
            },
          ]}
        />
      </div>
    );
  }

  if (detailQuery.isLoading) {
    return <LoadingSkeleton rows={6} />;
  }

  if (detailQuery.error || !detailQuery.data) {
    return (
      <ErrorState
        message={detailQuery.error instanceof Error ? detailQuery.error.message : 'Unable to load tenant environment'}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const org = detailQuery.data;
  const tabs = [
    { key: 'overview', label: 'Overview', icon: Building2 },
    { key: 'users', label: 'Users & Memberships', icon: Users },
    { key: 'experience', label: 'Tenant Experience', icon: Palette },
    { key: 'product', label: 'Product & Quotas', icon: Sliders },
    { key: 'integrations', label: 'Integrations', icon: Plug },
    { key: 'operations', label: 'Operations', icon: Layers },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-display font-bold text-[#111827]">{org.name}</h1>
            <StatusIndicator status={org.status} />
            <Badge variant="neutral">{org.subscription?.plan.name ?? 'No Plan'}</Badge>
          </div>
          <p className="text-xs text-[#6B7280] mt-0.5 font-mono">
            Tenant ID: {org.id} · Slug: {org.slug}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/admin/tenant">
            <Button size="sm" variant="secondary">
              All Organizations
            </Button>
          </Link>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-[#E5E7EB] overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeSection === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => navigate(`/admin/tenant/${org.id}/${tab.key}`)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#111827] text-[#111827] font-semibold'
                  : 'border-transparent text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {org.access && Object.values(org.access).some((v) => !v) && (
        <p role="status" className="text-xs text-[#6B7280] border border-[#E5E7EB] rounded-lg px-3 py-2 bg-white">
          Your admin role can't view:{' '}
          {Object.entries(org.access)
            .filter(([, allowed]) => !allowed)
            .map(([k]) => ({ billing: 'billing', aiUsage: 'AI usage & credits', integrations: 'integrations', security: 'audit logs & API keys', users: 'invitations', support: 'support tickets' })[k])
            .join(', ')}
          . Those sections show no data.
        </p>
      )}
      {activeSection === 'overview' && <TenantOverviewSection org={org} />}
      {activeSection === 'users' && <TenantUsersSection org={org} />}
      {activeSection === 'experience' && <TenantExperienceSection org={org} />}
      {activeSection === 'product' && <TenantProductSection org={org} />}
      {activeSection === 'integrations' && <TenantIntegrationsSection org={org} />}
      {activeSection === 'operations' && <TenantOperationsSection org={org} />}
    </div>
  );
}
