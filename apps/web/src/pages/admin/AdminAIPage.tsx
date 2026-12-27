import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CheckCircle2, Sparkles, Trash2, Zap } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';

interface AdminAIProviderDTO {
  id: string;
  scope: 'platform' | 'organization';
  organizationId: string | null;
  organizationName: string;
  name: string;
  type: 'OPENAI' | 'GEMINI' | 'ANTHROPIC' | 'OLLAMA' | 'OPENAI_COMPATIBLE';
  baseUrl: string | null;
  hasApiKey: boolean;
  defaultModelKey: string | null;
  fallbackModelKey: string | null;
  status: string;
  lastError: string | null;
  isEnabled: boolean;
  isDefault: boolean;
}

interface AIUsageOverviewDTO {
  totals: { requests: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number };
  byModel: Array<{
    providerType: string;
    modelKey: string;
    requests: number;
    tokens: number;
    estimatedCostUsd: number;
  }>;
  byTenant: Array<{
    organizationId: string;
    organizationName: string;
    requests: number;
    tokens: number;
    estimatedCostUsd: number;
  }>;
}

export function AdminAIPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [form, setForm] = useState({
    name: 'OmniRoute Gateway',
    type: 'OPENAI_COMPATIBLE',
    baseUrl: 'http://localhost:20128/v1',
    apiKey: '',
    defaultModelKey: 'gpt-4o-mini',
    fallbackModelKey: '',
    isDefault: true,
  });

  const providersQuery = useQuery({
    queryKey: ['admin-ai-providers'],
    queryFn: () => api.get<AdminAIProviderDTO[]>('/admin/ai/providers'),
  });

  const usageQuery = useQuery({
    queryKey: ['admin-ai-usage'],
    queryFn: () => api.get<AIUsageOverviewDTO>('/admin/ai/usage'),
  });

  const createMutation = useMutation({
    mutationFn: () => api.post('/admin/ai/providers', form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-ai-providers'] });
      pushToast({ title: 'Platform AI provider saved', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Error',
        variant: 'error',
      }),
  });

  const testMutation = useMutation({
    mutationFn: (id: string) =>
      api.post<{ ok: boolean; latencyMs: number; availableModels?: string[]; error?: string }>(
        `/admin/ai/providers/${id}/test`
      ),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin-ai-providers'] });
      pushToast({
        title: res.ok ? `Connected (${res.latencyMs}ms)` : 'Connection failed',
        description: res.ok
          ? `${res.availableModels?.length ?? 0} models discovered`
          : res.error,
        variant: res.ok ? 'success' : 'error',
      });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isEnabled, isDefault }: { id: string; isEnabled?: boolean; isDefault?: boolean }) =>
      api.patch(`/admin/ai/providers/${id}`, { isEnabled, isDefault }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-ai-providers'] });
      pushToast({ title: 'Provider updated', variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/ai/providers/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-ai-providers'] });
      pushToast({ title: 'Provider removed', variant: 'warning' });
    },
  });

  const applyOmniRoutePreset = () => {
    setForm({
      name: 'OmniRoute Gateway',
      type: 'OPENAI_COMPATIBLE',
      baseUrl: 'http://localhost:20128/v1',
      apiKey: form.apiKey,
      defaultModelKey: 'gpt-4o-mini',
      fallbackModelKey: '',
      isDefault: true,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-ink">
            Platform AI Providers & OmniRoute Hub
          </h1>
          <p className="text-xs text-ink3 mt-0.5">
            Platform-wide providers configured here are immediately available to all workspaces in `/app` when no org-specific override is set.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={applyOmniRoutePreset}>
          <Sparkles className="h-3.5 w-3.5 text-emerald-500" /> Fill OmniRoute Preset
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-5 p-5 space-y-3 h-fit">
          <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Bot className="h-4 w-4 text-ink2" /> Add Global Platform Provider
          </h2>
          <Input
            label="Display Name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <div>
            <label className="block text-xs font-medium text-ink2 mb-1">Provider Type</label>
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="w-full h-9 rounded-lg border border-line px-2.5 text-xs bg-surface"
            >
              <option value="OPENAI_COMPATIBLE">OpenAI-Compatible (OmniRoute / LiteLLM / vLLM)</option>
              <option value="OPENAI">OpenAI</option>
              <option value="GEMINI">Google Gemini</option>
              <option value="ANTHROPIC">Anthropic</option>
              <option value="OLLAMA">Ollama (Local)</option>
            </select>
          </div>
          <Input
            label="Base URL (include /v1 for OpenAI-compatible)"
            placeholder="http://localhost:20128/v1"
            value={form.baseUrl}
            onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
          />
          <Input
            label="API Key (optional for local routers)"
            type="password"
            placeholder="sk-..."
            value={form.apiKey}
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Default Model Key"
              value={form.defaultModelKey}
              onChange={(e) => setForm({ ...form, defaultModelKey: e.target.value })}
            />
            <Input
              label="Fallback Model (optional)"
              value={form.fallbackModelKey}
              onChange={(e) => setForm({ ...form, fallbackModelKey: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-ink2">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
            />
            Set as default platform AI provider
          </label>
          <Button
            className="w-full"
            loading={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            Save Platform Provider
          </Button>
        </Card>

        <div className="lg:col-span-7 space-y-3">
          {providersQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            (providersQuery.data ?? []).map((p) => (
              <Card key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">{p.name}</p>
                    <Badge variant={p.scope === 'platform' ? 'brand' : 'neutral'}>
                      {p.organizationName}
                    </Badge>
                    <Badge
                      variant={
                        p.status === 'CONNECTED'
                          ? 'success'
                          : p.status === 'ERROR'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {p.status}
                    </Badge>
                    {p.isDefault && (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" /> Default
                      </Badge>
                    )}
                    {!p.isEnabled && <Badge variant="danger">Disabled</Badge>}
                  </div>
                  <p className="text-xs text-ink3 mt-1 font-mono truncate">
                    {p.type} · {p.defaultModelKey ?? 'auto'} · {p.baseUrl ?? 'default endpoint'}
                  </p>
                  {p.lastError && <p className="text-[11px] text-red-600 mt-1">{p.lastError}</p>}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={testMutation.isPending}
                    onClick={() => testMutation.mutate(p.id)}
                  >
                    <Zap className="h-3.5 w-3.5" /> Test
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => toggleMutation.mutate({ id: p.id, isEnabled: !p.isEnabled })}
                  >
                    {p.isEnabled ? 'Disable' : 'Enable'}
                  </Button>
                  {!p.isDefault && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => toggleMutation.mutate({ id: p.id, isDefault: true })}
                    >
                      Make Default
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => window.confirm(`Remove ${p.name} and its key? Customers without their own key can no longer use it.`) && deleteMutation.mutate(p.id)}>
                    <Trash2 className="h-3.5 w-3.5 text-red-600" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      </div>

      {/* Platform AI Usage */}
      {usageQuery.data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink">Usage by Model</h3>
            {usageQuery.data.byModel.length === 0 ? (
              <p className="text-xs text-ink3">No AI completions recorded yet.</p>
            ) : (
              <div className="divide-y divide-line text-xs">
                {usageQuery.data.byModel.map((m, idx) => (
                  <div key={idx} className="py-2 flex items-center justify-between">
                    <span className="font-mono text-ink">
                      {m.providerType} / {m.modelKey}
                    </span>
                    <span className="text-ink3 tabular-nums">
                      {m.requests} reqs · {m.tokens.toLocaleString()} tok · ${m.estimatedCostUsd.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink">Usage by Tenant</h3>
            {usageQuery.data.byTenant.length === 0 ? (
              <p className="text-xs text-ink3">No tenant AI usage recorded yet.</p>
            ) : (
              <div className="divide-y divide-line text-xs">
                {usageQuery.data.byTenant.map((t) => (
                  <div key={t.organizationId} className="py-2 flex items-center justify-between">
                    <span className="font-medium text-ink">{t.organizationName}</span>
                    <span className="text-ink3 tabular-nums">
                      {t.requests} reqs · {t.tokens.toLocaleString()} tok · ${t.estimatedCostUsd.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
