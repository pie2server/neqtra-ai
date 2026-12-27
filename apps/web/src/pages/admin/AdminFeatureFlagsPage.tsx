import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Plus, Trash2 } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';

interface FeatureFlagDTO {
  id: string;
  organizationId: string | null;
  key: string;
  enabled: boolean;
  description: string | null;
  rolloutPercent?: number;
  allowedPlanCodes?: string[];
  organization?: { id: string; name: string; slug: string } | null;
}

interface TenantOption {
  id: string;
  name: string;
}

const CONTROL_PRESETS = [
  {
    key: 'maintenance_mode',
    defaultEnabled: false,
    description: 'Locks /app for non-admin users with a maintenance notice.',
  },
  {
    key: 'platform_banner',
    defaultEnabled: false,
    description: 'Scheduled maintenance tonight at 02:00 UTC.',
  },
  {
    key: 'ai_agents_enabled',
    defaultEnabled: true,
    description: 'Controls access to AI Agents & Knowledge Base in /app.',
  },
  {
    key: 'workflows_enabled',
    defaultEnabled: true,
    description: 'Controls access to Visual Workflows & Automations in /app.',
  },
  {
    key: 'billing_enabled',
    defaultEnabled: true,
    description: 'Controls access to Billing & Subscriptions in /app.',
  },
  {
    key: 'api_keys_enabled',
    defaultEnabled: true,
    description: 'Controls access to MCP & API Keys in /app.',
  },
];

export function AdminFeatureFlagsPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [form, setForm] = useState({
    key: '',
    description: '',
    organizationId: '',
    enabled: true,
    rolloutPercent: 100,
    allowedPlanCodes: '',
  });

  const flagsQuery = useQuery({
    queryKey: ['admin-feature-flags'],
    queryFn: () => api.get<FeatureFlagDTO[]>('/admin/feature-flags'),
  });

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants-options'],
    queryFn: () => api.get<TenantOption[]>('/admin/tenants?limit=500'),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-feature-flags'] });
    queryClient.invalidateQueries({ queryKey: ['auth-runtime'] });
  };

  const upsertMutation = useMutation({
    mutationFn: (payload: {
      key: string;
      enabled: boolean;
      description?: string;
      organizationId?: string | null;
      rolloutPercent?: number;
      allowedPlanCodes?: string[];
    }) => api.post('/admin/feature-flags', payload),
    onSuccess: () => {
      invalidate();
      setForm({
        key: '',
        description: '',
        organizationId: '',
        enabled: true,
        rolloutPercent: 100,
        allowedPlanCodes: '',
      });
      pushToast({ title: 'Feature flag & rollout saved (live in /app)', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Failed to save flag',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`/admin/feature-flags/${id}`, { enabled }),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'Feature flag toggled', variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/feature-flags/${id}`),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'Feature flag deleted', variant: 'warning' });
    },
  });

  const globalFlagMap = new Map(
    (flagsQuery.data ?? []).filter((f) => !f.organizationId).map((f) => [f.key, f])
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-display font-bold text-ink">
          Feature Flags & Live User App Controls
        </h1>
        <p className="text-xs text-ink3 mt-0.5">
          Toggle global or per-tenant feature flags. Built-in control keys immediately update the User Dashboard (`/app`).
        </p>
      </div>

      {/* Live User App Control Presets */}
      <Card className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-ink">Built-In User App Controls</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {CONTROL_PRESETS.map((preset) => {
            const existing = globalFlagMap.get(preset.key);
            const currentEnabled = existing ? existing.enabled : preset.defaultEnabled;
            return (
              <div
                key={preset.key}
                className="p-3.5 rounded-xl border border-line bg-well flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-ink">
                      {preset.key}
                    </span>
                    <Badge variant={currentEnabled ? 'success' : 'neutral'}>
                      {currentEnabled ? 'ON' : 'OFF'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-ink3 mt-1">
                    {existing?.description ?? preset.description}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant={currentEnabled ? 'secondary' : 'primary'}
                  onClick={() => {
                    if (!window.confirm(`Turn ${preset.key} ${currentEnabled ? 'off' : 'on'} for every customer now?`)) return;
                    if (existing) {
                      toggleMutation.mutate({ id: existing.id, enabled: !existing.enabled });
                    } else {
                      upsertMutation.mutate({
                        key: preset.key,
                        enabled: !preset.defaultEnabled,
                        description: preset.description,
                        organizationId: null,
                      });
                    }
                  }}
                >
                  {currentEnabled ? 'Turn OFF' : 'Turn ON'}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-4 p-5 space-y-3 h-fit">
          <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Flag className="h-4 w-4 text-ink2" /> Add / Override Flag
          </h2>
          <Input
            label="Flag Key"
            placeholder="platform_banner"
            value={form.key}
            onChange={(e) => setForm({ ...form, key: e.target.value })}
          />
          <Input
            label="Description / Banner Text"
            placeholder="Message or description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <div>
            <label className="block text-xs font-medium text-ink2 mb-1">
              Target Scope
            </label>
            <select
              value={form.organizationId}
              onChange={(e) => setForm({ ...form, organizationId: e.target.value })}
              className="w-full h-9 rounded-lg border border-line px-2.5 text-xs bg-surface"
            >
              <option value="">Global (All Tenants)</option>
              {(tenantsQuery.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  Tenant Override: {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink2 mb-1">
              Rollout Percentage ({form.rolloutPercent}%)
            </label>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={form.rolloutPercent}
              onChange={(e) => setForm({ ...form, rolloutPercent: Number(e.target.value) })}
              className="w-full"
            />
          </div>
          <Input
            label="Allowed Plan Codes (comma-separated, optional)"
            placeholder="growth,agency"
            value={form.allowedPlanCodes}
            onChange={(e) => setForm({ ...form, allowedPlanCodes: e.target.value })}
          />
          <label className="flex items-center gap-2 text-xs text-ink2">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            Enabled
          </label>
          <Button
            className="w-full"
            disabled={form.key.trim().length < 2}
            loading={upsertMutation.isPending}
            onClick={() =>
              upsertMutation.mutate({
                key: form.key.trim(),
                enabled: form.enabled,
                description: form.description.trim() || undefined,
                organizationId: form.organizationId || null,
                rolloutPercent: form.rolloutPercent,
                allowedPlanCodes: form.allowedPlanCodes
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          >
            <Plus className="h-3.5 w-3.5" /> Save Feature Flag
          </Button>
        </Card>

        <Card className="lg:col-span-8 overflow-hidden">
          <div className="p-4 border-b border-line">
            <h2 className="text-sm font-semibold text-ink">All Configured Flags</h2>
          </div>
          {flagsQuery.isLoading ? (
            <div className="p-4 space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : !(flagsQuery.data ?? []).length ? (
            <p className="p-6 text-xs text-ink3 text-center">
              No custom feature flags stored yet. Toggle a preset above or add one on the left.
            </p>
          ) : (
            <div className="divide-y divide-line">
              {(flagsQuery.data ?? []).map((f) => (
                <div key={f.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-semibold text-ink">{f.key}</span>
                      <Badge variant={f.organizationId ? 'warning' : 'brand'}>
                        {f.organization ? f.organization.name : 'Global'}
                      </Badge>
                      <Badge variant={f.enabled ? 'success' : 'neutral'}>
                        {f.enabled ? 'Enabled' : 'Disabled'}
                      </Badge>
                      {typeof f.rolloutPercent === 'number' && f.rolloutPercent < 100 && (
                        <Badge variant="neutral">{f.rolloutPercent}% rollout</Badge>
                      )}
                      {f.allowedPlanCodes && f.allowedPlanCodes.length > 0 && (
                        <Badge variant="neutral">Plans: {f.allowedPlanCodes.join(',')}</Badge>
                      )}
                    </div>
                    {f.description && (
                      <p className="text-[11px] text-ink3 mt-1">{f.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => toggleMutation.mutate({ id: f.id, enabled: !f.enabled })}
                    >
                      {f.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => deleteMutation.mutate(f.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
