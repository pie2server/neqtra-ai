import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { Badge, Card } from '../../ui/Primitives';
import { AuditTimeline, StatusIndicator } from '../AdminPrimitives';
import type { TenantDetailDTO } from './types';

interface OrgConfigHistoryItem {
  id: string;
  domain: string;
  slugOrKey: string;
  version: number;
  status: string;
  releaseNotes: string | null;
  createdAt: string;
}

export function TenantOperationsSection({ org }: { org: TenantDetailDTO }) {
  const releasesQuery = useQuery({
    queryKey: ['admin-tenant-releases', org.id],
    queryFn: () =>
      api.get<{ versions: OrgConfigHistoryItem[] }>(
        `/admin/studio/configs?scopeType=ORGANIZATION&organizationId=${org.id}`
      ),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink3">
              Recent AI Inference Ledger ({org.aiUsage.requests} total calls)
            </h3>
            <span className="text-[11px] font-mono text-ink3">
              Est. ${org.aiUsage.estimatedCostUsd.toFixed(4)}
            </span>
          </div>
          {org.aiUsage.recentRecords.length === 0 ? (
            <p className="text-xs text-ink3 py-4">No AI inference records recorded yet.</p>
          ) : (
            <div className="divide-y divide-line text-xs max-h-64 overflow-y-auto">
              {org.aiUsage.recentRecords.map((rec) => (
                <div key={rec.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">
                      {rec.providerType} · {rec.modelKey}
                    </p>
                    <p className="text-[11px] text-ink3">
                      {rec.inputTokens + rec.outputTokens} tokens · ${rec.estimatedCostUsd.toFixed(4)}
                    </p>
                  </div>
                  <span className="text-[11px] text-ink3">
                    {new Date(rec.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink3">
              Configuration Release History
            </h3>
            <Link to="/admin/studio/releases" className="text-xs font-medium text-emerald-600 hover:underline">
              Open Governance
            </Link>
          </div>
          {(releasesQuery.data?.versions ?? []).length === 0 ? (
            <p className="text-xs text-ink3 py-4">No tenant-specific experience versions yet.</p>
          ) : (
            <div className="divide-y divide-line text-xs max-h-64 overflow-y-auto">
              {(releasesQuery.data?.versions ?? []).map((v) => (
                <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-ink">
                      {v.domain} v{v.version}
                    </p>
                    <p className="text-[11px] text-ink3">{v.releaseNotes ?? 'Draft snapshot'}</p>
                  </div>
                  <StatusIndicator status={v.status} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink3">
            Organization API Keys ({org.security.apiKeys.length})
          </h3>
          {org.security.apiKeys.length === 0 ? (
            <p className="text-xs text-ink3 py-3">No API keys created.</p>
          ) : (
            <div className="divide-y divide-line text-xs">
              {org.security.apiKeys.map((k) => (
                <div key={k.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">
                      {k.name} (<span className="font-mono">{k.keyPrefix}***</span>)
                    </p>
                    <p className="text-[11px] text-ink3">Scopes: {k.scopes.join(', ') || 'read'}</p>
                  </div>
                  <Badge variant={k.revokedAt ? 'danger' : 'success'}>
                    {k.revokedAt ? 'Revoked' : 'Active'}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink3">
            Tenant Activity &amp; Security Audit Trail
          </h3>
          <AuditTimeline events={org.activity.slice(0, 12)} />
        </Card>
      </div>
    </div>
  );
}
