import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { Badge, Card, Skeleton } from '../ui/Primitives';

const linkClass = 'text-xs font-semibold text-emerald-600 hover:underline';

export function AiUsageCard() {
  const activeOrgId = useAuthStore((s) => s.activeOrgId);
  const usage = useQuery({
    queryKey: ['settings-ai-usage', activeOrgId],
    queryFn: () =>
      api.get<{
        totals: {
          requests: number;
          inputTokens: number;
          outputTokens: number;
          estimatedCostUsd: number;
        };
      }>('/ai/usage'),
    enabled: Boolean(activeOrgId),
  });
  const totals = usage.data?.totals;
  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">AI usage</h2>
        <Link to="/app/billing" className={linkClass}>
          Billing and credits
        </Link>
      </div>
      {usage.isError ? (
        <p className="text-xs text-red-700">{usage.error.message}</p>
      ) : !totals ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['AI requests', totals.requests.toLocaleString()],
            ['Input tokens', totals.inputTokens.toLocaleString()],
            ['Output tokens', totals.outputTokens.toLocaleString()],
            ['Estimated cost', `$${totals.estimatedCostUsd.toFixed(4)}`],
          ].map(([label, value]) => (
            <div key={label} className="p-4 rounded-xl border border-line bg-well">
              <p className="text-xs text-ink3">{label}</p>
              <p className="text-xl font-display font-bold text-ink mt-1 tabular-nums">
                {value}
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function AiProvidersCard() {
  const activeOrgId = useAuthStore((s) => s.activeOrgId);
  const providers = useQuery({
    queryKey: ['ai-providers', activeOrgId],
    queryFn: () =>
      api.get<
        Array<{ id: string; name: string; defaultModelKey: string | null; ready?: boolean }>
      >('/ai/providers'),
    enabled: Boolean(activeOrgId),
  });
  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">Connected AI</h2>
        <Link to="/app/agents?tab=providers" className={linkClass}>
          Connect or change AI
        </Link>
      </div>
      {providers.isError ? (
        <p className="text-xs text-red-700">{providers.error.message}</p>
      ) : !providers.data ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="divide-y divide-line border border-line rounded-lg">
          {providers.data.map((p) => (
            <div key={p.id} className="p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-ink">{p.name}</p>
                {p.defaultModelKey && (
                  <p className="text-xs text-ink3">{p.defaultModelKey}</p>
                )}
              </div>
              <Badge variant={p.ready ? 'success' : 'neutral'}>
                {p.ready ? 'Ready' : 'Not connected'}
              </Badge>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
