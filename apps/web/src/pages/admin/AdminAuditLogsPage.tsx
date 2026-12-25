import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollText, Search } from 'lucide-react';
import { TablePager } from '../../components/admin/AdminDataTable';
import { api } from '../../lib/api';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

interface AuditLogDTO {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  ipAddress: string | null;
  details: unknown;
  createdAt: string;
  user?: { email: string; fullName: string } | null;
  organization?: { id: string; name: string; slug: string } | null;
}

export function AdminAuditLogsPage() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, action]);

  const logsQuery = useQuery({
    queryKey: ['admin-audit-logs', search, action, page],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (action.trim()) qs.set('action', action.trim());
      qs.set('page', String(page));
      qs.set('limit', '100');
      return api.getPage<AuditLogDTO>(`/admin/audit-logs?${qs.toString()}`);
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Platform Audit Logs</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Immutable security and administrative event trail across all tenants and platform controls.
        </p>
      </div>

      <Card className="p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by user email, organization, resource, or action..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <input
          type="text"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Filter action (e.g. TENANT_, ADMIN_)"
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs w-60 focus:outline-none focus:border-[#2563EB]"
        />
      </Card>

      <Card className="overflow-hidden">
        {logsQuery.isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : !logsQuery.data?.data.length ? (
          <EmptyState
            icon={<ScrollText className="h-5 w-5" />}
            title="No audit events found"
            description="Administrative and tenant actions will appear here as they occur."
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {logsQuery.data.data.map((log) => (
              <div key={log.id} className="p-4 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={log.action.startsWith('ADMIN_') || log.action.startsWith('TENANT_') ? 'brand' : 'neutral'}>
                      {log.action}
                    </Badge>
                    <span className="font-mono text-[11px] text-[#4B5563]">
                      {log.resource}
                      {log.resourceId ? ` (${log.resourceId.slice(0, 8)}...)` : ''}
                    </span>
                    {log.organization && (
                      <Badge variant="neutral">{log.organization.name}</Badge>
                    )}
                  </div>
                  <span className="text-[11px] text-[#6B7280] tabular-nums">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-[#6B7280]">
                  Actor: {log.user ? `${log.user.fullName} (${log.user.email})` : 'System'}
                  {log.ipAddress ? ` · IP ${log.ipAddress}` : ''}
                </p>
                {log.details !== null && log.details !== undefined && (
                  <pre className="text-[11px] font-mono bg-[#F8F9FB] border border-[#E5E7EB] rounded-lg p-2 overflow-x-auto text-[#374151]">
                    {JSON.stringify(log.details)}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
        {logsQuery.data && (
          <TablePager
            page={page}
            totalPages={logsQuery.data.meta.totalPages}
            total={logsQuery.data.meta.total}
            onPageChange={setPage}
          />
        )}
      </Card>
    </div>
  );
}
