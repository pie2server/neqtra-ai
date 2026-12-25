import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shield, Activity, Building2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { useAuthStore } from '../../store/auth';
import { Button } from '../../components/ui/Button';
import { Badge, Card } from '../../components/ui/Primitives';

export function SuperAdminPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const myOrganizations = useAuthStore((s) => s.user?.organizations);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () =>
      api.get<{
        totalTenants: number;
        payingTenants: number;
        trialTenants: number;
        suspendedTenants: number;
        totalUsers: number;
        mrrCents: number;
        arrCents: number;
        aiRequests: number;
        estimatedAiCostUsd: number;
        workflowExecutions: number;
      }>('/admin/overview'),
  });

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants'],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          name: string;
          slug: string;
          status: string;
          _count: { members: number; workspaces: number };
        }>
      >('/admin/tenants'),
  });

  const healthQuery = useQuery({
    queryKey: ['admin-health'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        process: { uptimeSec: number; rssMb: number; nodeVersion: string };
      }>('/admin/system-health'),
  });

  const suspendMutation = useMutation({
    mutationFn: (id: string) =>
      api.post(`/admin/tenants/${id}/suspend`, { reason: 'Suspended by Platform Super Admin' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-tenants'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      pushToast({ title: 'Tenant suspended (data preserved)', variant: 'warning' });
    },
    onSettled: () => setConfirmingId(null),
  });

  const reactivateMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/tenants/${id}/reactivate`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-tenants'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      pushToast({ title: 'Tenant reactivated', variant: 'success' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827] flex items-center gap-2">
            <Shield className="h-5 w-5" /> Platform Super Admin
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Global tenant governance, SaaS MRR/ARR, AI operating cost, and system health.
          </p>
        </div>
        {healthQuery.data && (
          <Badge variant="success">
            <Activity className="h-3 w-3" /> DB {healthQuery.data.database.latencyMs}ms · RSS{' '}
            {healthQuery.data.process.rssMb}MB
          </Badge>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Card className="p-4">
          <p className="text-xs text-[#6B7280]">Tenants</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {overviewQuery.data?.totalTenants ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#6B7280]">Platform MRR</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums text-[#059669]">
            ${((overviewQuery.data?.mrrCents ?? 0) / 100).toLocaleString()}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#6B7280]">Platform ARR</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            ${((overviewQuery.data?.arrCents ?? 0) / 100).toLocaleString()}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#6B7280]">Total Users</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {overviewQuery.data?.totalUsers ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#6B7280]">Est. AI Cost</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            ${(overviewQuery.data?.estimatedAiCostUsd ?? 0).toFixed(4)}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[#E5E7EB] flex items-center gap-2">
          <Building2 className="h-4 w-4 text-[#4B5563]" />
          <h2 className="text-sm font-semibold text-[#111827]">Registered Tenants</h2>
        </div>
        <div className="divide-y divide-[#E5E7EB]">
          {tenantsQuery.data?.map((t) => (
            <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#111827]">{t.name}</p>
                <p className="text-xs text-[#6B7280] font-mono">
                  {t.slug} · {t._count.members} users · {t._count.workspaces} workspaces
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant={
                    t.status === 'ACTIVE'
                      ? 'success'
                      : t.status === 'SUSPENDED'
                        ? 'danger'
                        : 'brand'
                  }
                >
                  {t.status}
                </Badge>
                {t.status === 'SUSPENDED' ? (
                  <Button size="sm" variant="secondary" onClick={() => reactivateMutation.mutate(t.id)}>
                    Reactivate
                  </Button>
                ) : myOrganizations?.some((o) => o.id === t.id) ? (
                  <span className="text-xs text-[#6B7280]">Your business</span>
                ) : confirmingId === t.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={suspendMutation.isPending}
                      onClick={() => suspendMutation.mutate(t.id)}
                    >
                      Yes, block their access
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmingId(null)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmingId(t.id)}>
                    Suspend
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
