import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, GitCompare, History, Rocket, RotateCcw } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { AdminDataTable } from '../../components/admin/AdminDataTable';
import {
  ConfirmationDialog,
  FilterBar,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';

interface ReleaseRow {
  id: string;
  scopeType: string;
  organization?: { name: string } | null;
  plan?: { name: string } | null;
  domain: string;
  slugOrKey: string;
  version: number;
  status: string;
  checksum: string;
  releaseNotes: string | null;
  publishedAt: string | null;
  createdAt: string;
  createdBy?: { email: string };
  publishedBy?: { email: string } | null;
}

export function AdminReleasesPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [domainFilter, setDomainFilter] = useState('ALL');
  const [scopeFilter, setScopeFilter] = useState('ALL');
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<ReleaseRow | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');

  const listQuery = useQuery({
    queryKey: ['admin-studio-releases', domainFilter, scopeFilter],
    queryFn: () =>
      api.get<{ versions: ReleaseRow[] }>(
        `/admin/studio/configs?domain=${domainFilter}&scopeType=${scopeFilter}`
      ),
  });

  const detailQuery = useQuery({
    queryKey: ['admin-studio-release-detail', inspectId],
    queryFn: () =>
      api.get<{
        version: ReleaseRow & { configJson: unknown };
        activePublished: (ReleaseRow & { configJson: unknown }) | null;
      }>(`/admin/studio/configs/${inspectId}`),
    enabled: Boolean(inspectId),
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/studio/configs/${id}/publish`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-studio-releases'] });
      void qc.invalidateQueries({ queryKey: ['admin-studio-release-detail'] });
      void qc.invalidateQueries({ queryKey: ['public-website-config'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
      pushToast({ title: 'Configuration version published', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Publish failed', variant: 'error' }),
  });

  const rollbackMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/admin/studio/configs/${id}/rollback`, { reason }),
    onSuccess: () => {
      setRollbackTarget(null);
      setRollbackReason('');
      void qc.invalidateQueries({ queryKey: ['admin-studio-releases'] });
      void qc.invalidateQueries({ queryKey: ['public-website-config'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
      pushToast({ title: 'Rolled back cleanly and audited', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Rollback failed', variant: 'error' }),
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">
          Publishing &amp; Configuration Governance
        </h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Inspect immutable draft/published snapshots, semantic diffs, and execute audited one-click rollbacks.
        </p>
      </div>

      <FilterBar>
        <select
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
        >
          <option value="ALL">All Domains</option>
          <option value="BRAND_TOKENS">Brand Tokens</option>
          <option value="WEBSITE_NAV">Website Nav &amp; Footer</option>
          <option value="WEBSITE_PAGE">Website Pages</option>
          <option value="APP_EXPERIENCE">App Experience</option>
        </select>

        <select
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
        >
          <option value="ALL">All Scopes</option>
          <option value="GLOBAL">Global</option>
          <option value="PLAN">Plan</option>
          <option value="ORGANIZATION">Organization</option>
        </select>
      </FilterBar>

      <AdminDataTable
        rows={listQuery.data?.versions ?? []}
        rowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyIcon={<History className="h-5 w-5" />}
        emptyTitle="No configuration versions created yet"
        emptyDescription="Save a draft or publish changes from Brand Studio, Website Studio, or App Experience Studio."
        columns={[
          {
            key: 'domain',
            header: 'Domain / Key',
            render: (r) => (
              <div>
                <p className="font-semibold text-[#111827]">
                  {r.domain} · <span className="font-mono">{r.slugOrKey}</span>
                </p>
                <p className="text-[11px] text-[#6B7280]">
                  {r.organization?.name ?? r.plan?.name ?? r.scopeType}
                </p>
              </div>
            ),
          },
          {
            key: 'ver',
            header: 'Version',
            render: (r) => <Badge variant="neutral">v{r.version}</Badge>,
          },
          {
            key: 'status',
            header: 'Status',
            render: (r) => <StatusIndicator status={r.status} />,
          },
          {
            key: 'notes',
            header: 'Release Notes & Author',
            render: (r) => (
              <div className="max-w-xs">
                <p className="text-xs text-[#111827] truncate">{r.releaseNotes ?? '—'}</p>
                <p className="text-[11px] text-[#6B7280]">{r.createdBy?.email}</p>
              </div>
            ),
          },
          {
            key: 'act',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => setInspectId(r.id)}>
                  <Eye className="h-3.5 w-3.5" /> Diff
                </Button>
                {r.status === 'DRAFT' ? (
                  <Button
                    size="sm"
                    onClick={() => publishMutation.mutate(r.id)}
                    loading={publishMutation.isPending}
                  >
                    <Rocket className="h-3.5 w-3.5" /> Publish
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRollbackTarget(r)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restore
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <Drawer
        open={Boolean(inspectId)}
        onClose={() => setInspectId(null)}
        title={detailQuery.data ? `${detailQuery.data.version.domain} v${detailQuery.data.version.version}` : 'Inspect Version'}
        widthClass="max-w-3xl"
      >
        {detailQuery.data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[#6B7280]">SHA-256: {detailQuery.data.version.checksum}</span>
              <StatusIndicator status={detailQuery.data.version.status} />
            </div>
            {detailQuery.data.activePublished &&
              typeof detailQuery.data.version.configJson === 'object' &&
              detailQuery.data.version.configJson !== null &&
              typeof detailQuery.data.activePublished.configJson === 'object' &&
              detailQuery.data.activePublished.configJson !== null && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[#111827]">Changed Top-Level Keys:</span>
                  {(() => {
                    const a = detailQuery.data!.version.configJson as Record<string, unknown>;
                    const b = detailQuery.data!.activePublished!.configJson as Record<string, unknown>;
                    const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).filter(
                      (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])
                    );
                    return keys.length === 0 ? (
                      <Badge variant="success">Identical to Currently Live</Badge>
                    ) : (
                      keys.map((k) => (
                        <Badge key={k} variant="warning">
                          {k}
                        </Badge>
                      ))
                    );
                  })()}
                </div>
              )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
              <Card className="p-3 space-y-2">
                <p className="font-semibold text-[#111827] flex items-center gap-1.5">
                  <GitCompare className="h-3.5 w-3.5 text-[#059669]" /> Selected Snapshot (v{detailQuery.data.version.version})
                </p>
                <pre className="bg-[#FAFAFA] p-2.5 rounded-lg overflow-auto max-h-96 font-mono">
                  {JSON.stringify(detailQuery.data.version.configJson, null, 2)}
                </pre>
              </Card>
              <Card className="p-3 space-y-2">
                <p className="font-semibold text-[#111827]">
                  Currently Live ({detailQuery.data.activePublished ? `v${detailQuery.data.activePublished.version}` : 'Code Default'})
                </p>
                <pre className="bg-[#FAFAFA] p-2.5 rounded-lg overflow-auto max-h-96 font-mono">
                  {detailQuery.data.activePublished
                    ? JSON.stringify(detailQuery.data.activePublished.configJson, null, 2)
                    : 'No published DB pointer yet (falling back cleanly to built-in defaults).'}
                </pre>
              </Card>
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmationDialog
        open={Boolean(rollbackTarget)}
        onClose={() => {
          setRollbackTarget(null);
          setRollbackReason('');
        }}
        title={`Restore ${rollbackTarget?.domain} v${rollbackTarget?.version}`}
        description="Creates an audited rollback release promoting this historical configuration snapshot to active status."
        confirmLabel="Confirm Rollback"
        danger={false}
        loading={rollbackMutation.isPending}
        onConfirm={() => {
          if (rollbackTarget) {
            rollbackMutation.mutate({
              id: rollbackTarget.id,
              reason: rollbackReason.trim() || 'Restored historical configuration snapshot',
            });
          }
        }}
      />
    </div>
  );
}
