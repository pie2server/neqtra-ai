import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plug, RefreshCw, ShieldOff } from 'lucide-react';
import { api, ApiClientError } from '../../../lib/api';
import { useToastStore } from '../../../store/toast';
import { Badge, Card, EmptyState } from '../../ui/Primitives';
import { Button } from '../../ui/Button';
import { StatusIndicator } from '../AdminPrimitives';
import type { TenantDetailDTO } from './types';

export function TenantIntegrationsSection({ org }: { org: TenantDetailDTO }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const reauthMutation = useMutation({
    mutationFn: (integrationId: string) =>
      api.post(`/admin/integrations/${integrationId}/mark-reauth`, {}),
    onSuccess: () => {
      pushToast({ title: 'Integration flagged for customer reconnection cleanly', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Action failed', variant: 'error' }),
  });

  const disableMutation = useMutation({
    mutationFn: (integrationId: string) =>
      api.post(`/admin/integrations/${integrationId}/disable`, {}),
    onSuccess: () => {
      pushToast({ title: 'Integration disabled cleanly and audited', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-detail', org.id] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Disable failed', variant: 'error' }),
  });

  const failedCount = org.integrations.filter(
    (i) => i.status === 'ERROR' || i.status === 'REQUIRES_REAUTH' || Boolean(i.lastError)
  ).length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-2.5 text-xs text-[#374151] flex items-center justify-between gap-3">
        <span>
          Sanitized view only: encrypted OAuth refresh tokens, API secrets, and raw webhook secrets remain redacted server-side.
        </span>
        <Badge variant={failedCount > 0 ? 'warning' : 'success'}>
          {failedCount} Failed / Needs Reauth
        </Badge>
      </div>

      <Card className="p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
          Connected Tenant Integrations ({org.integrations.length})
        </h3>

        {org.integrations.length === 0 ? (
          <EmptyState
            icon={<Plug className="h-5 w-5" />}
            title="No integrations configured"
            description="No email, CRM, calendar, or LinkedIn providers have been connected in this tenant's workspaces."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E5E7EB] text-[11px] uppercase tracking-wider text-[#6B7280]">
                  <th className="py-2 pr-3">Provider</th>
                  <th className="py-2 px-3">Account</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Last Sync / Error</th>
                  <th className="py-2 pl-3 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {org.integrations.map((intg) => (
                  <tr key={intg.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#111827]">{intg.displayName}</p>
                      <p className="text-[11px] font-mono text-[#6B7280]">
                        {intg.provider} · secret v{intg.webhookSecretVersion}
                      </p>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-[#374151]">
                      {intg.accountEmail ?? 'Token / Key auth'}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusIndicator status={intg.status} />
                    </td>
                    <td className="py-2.5 px-3 max-w-xs">
                      <p className="text-[11px] text-[#6B7280]">
                        {intg.lastSyncedAt
                          ? `Synced ${new Date(intg.lastSyncedAt).toLocaleString()}`
                          : 'Never synced'}
                      </p>
                      {intg.lastError && (
                        <p className="text-[11px] text-rose-700 truncate mt-0.5">{intg.lastError}</p>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={reauthMutation.isPending}
                        onClick={() => reauthMutation.mutate(intg.id)}
                      >
                        <RefreshCw className="h-3 w-3" /> Require Reauth
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={intg.status === 'DISABLED'}
                        loading={disableMutation.isPending}
                        onClick={() => disableMutation.mutate(intg.id)}
                      >
                        <ShieldOff className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
          Recent Webhook Delivery Failures ({org.webhookFailures.length})
        </h3>
        {org.webhookFailures.length === 0 ? (
          <p className="text-xs text-[#6B7280] py-3">Zero unverified or failed inbound webhook events recorded.</p>
        ) : (
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {org.webhookFailures.map((w) => (
              <div key={w.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <p className="font-mono font-semibold text-[#111827]">
                    {w.provider} · {w.eventType ?? 'event'}
                  </p>
                  <p className="text-[11px] text-rose-700">{w.error ?? 'Signature verification failed'}</p>
                </div>
                <span className="text-[11px] text-[#6B7280]">
                  {new Date(w.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
