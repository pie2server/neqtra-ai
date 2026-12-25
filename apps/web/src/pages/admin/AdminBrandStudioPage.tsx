import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Palette, Sparkles, CheckCircle2, ArrowRight } from 'lucide-react';
import {
  DEFAULT_BRAND_TOKENS,
  contrastRatio,
  type BrandTokensConfig,
  type ExperienceScopeType,
} from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { ThemeTokenScope } from '../../components/experience/ThemeTokenProvider';
import {
  PublishReleaseModal,
  StudioWorkspaceFrame,
  ViewportPreviewFrame,
  type PreviewViewport,
  type StudioValidationResult,
} from '../../components/admin/studio/StudioPrimitives';

interface StudioConfigsResp {
  versions: Array<{
    id: string;
    scopeType: ExperienceScopeType;
    organizationId: string | null;
    domain: string;
    slugOrKey: string;
    version: number;
    status: string;
    configJson: BrandTokensConfig;
    createdAt: string;
  }>;
  pointers: Array<{
    scopeKey: string;
    domain: string;
    activeVersionId: string;
    activeVersion: { id: string; version: number; publishedAt: string | null };
  }>;
}

export function AdminBrandStudioPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [scopeType, setScopeType] = useState<'GLOBAL' | 'ORGANIZATION'>('GLOBAL');
  const [organizationId, setOrganizationId] = useState('');
  const [tokens, setTokens] = useState<BrandTokensConfig>(DEFAULT_BRAND_TOKENS);
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [validationResult, setValidationResult] = useState<StudioValidationResult | null>(null);

  const orgsQuery = useQuery({
    queryKey: ['admin-tenants-options'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/admin/tenants?limit=500'),
  });

  const configsQuery = useQuery({
    queryKey: ['admin-studio-configs', 'BRAND_TOKENS', scopeType, organizationId],
    queryFn: () =>
      api.get<StudioConfigsResp>(
        `/admin/studio/configs?domain=BRAND_TOKENS&scopeType=${scopeType}${
          scopeType === 'ORGANIZATION' && organizationId ? `&organizationId=${organizationId}` : ''
        }`
      ),
  });

  useEffect(() => {
    const latest = configsQuery.data?.versions?.[0];
    if (latest?.configJson) {
      setTokens(latest.configJson);
      setSavedDraftId(latest.status === 'DRAFT' ? latest.id : null);
    } else {
      setTokens(DEFAULT_BRAND_TOKENS);
      setSavedDraftId(null);
    }
  }, [configsQuery.data, scopeType, organizationId]);

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      api.post<{ version: { id: string }; warnings: string[] }>('/admin/studio/configs/draft', {
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
        domain: 'BRAND_TOKENS',
        slugOrKey: 'default',
        configJson: tokens,
      }),
    onSuccess: (res) => {
      setSavedDraftId(res.version.id);
      void qc.invalidateQueries({ queryKey: ['admin-studio-configs'] });
      pushToast({ title: 'Brand draft saved', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Save failed', variant: 'error' }),
  });

  const publishMutation = useMutation({
    mutationFn: async (releaseNotes: string) => {
      let id = savedDraftId;
      if (!id) {
        const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
          scopeType,
          organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
          domain: 'BRAND_TOKENS',
          slugOrKey: 'default',
          configJson: tokens,
          releaseNotes,
        });
        id = draft.version.id;
      }
      return api.post(`/admin/studio/configs/${id}/publish`, { releaseNotes });
    },
    onSuccess: () => {
      setPublishOpen(false);
      setSavedDraftId(null);
      void qc.invalidateQueries({ queryKey: ['admin-studio-configs'] });
      void qc.invalidateQueries({ queryKey: ['public-website-config'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
      pushToast({ title: 'Brand theme published cleanly', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Publish failed', variant: 'error' }),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
        domain: 'BRAND_TOKENS',
        slugOrKey: 'default',
        configJson: tokens,
      });
      setSavedDraftId(draft.version.id);
      return api.post<StudioValidationResult>(`/admin/studio/configs/${draft.version.id}/validate`, {});
    },
    onSuccess: (res) => {
      setValidationResult(res);
      pushToast({
        title: res.valid ? 'Brand configuration valid' : 'Validation failed',
        variant: res.valid ? 'success' : 'error',
      });
    },
    onError: (e) => {
      const msg = e instanceof ApiClientError ? e.message : 'Validation failed';
      setValidationResult({ valid: false, errors: [msg], warnings: [] });
      pushToast({ title: msg, variant: 'error' });
    },
  });

  const warnings: string[] = [];
  const fgRatio = contrastRatio(tokens.colors.foreground, tokens.colors.background);
  const btnRatio = contrastRatio(tokens.colors.primaryForeground, tokens.colors.primary);
  if (fgRatio < 4.5) warnings.push(`Text contrast ratio ${fgRatio}:1 is below WCAG AA (4.5:1)`);
  if (btnRatio < 4.5) warnings.push(`Primary CTA button contrast ratio ${btnRatio}:1 is below 4.5:1`);

  return (
    <StudioWorkspaceFrame
      title="Brand & Design Tokens Studio"
      subtitle="Configure typography, brand palette, logos, and surface tokens globally or per tenant organization."
      scopeBadge={<Badge variant="brand">{scopeType}</Badge>}
      statusText={savedDraftId ? 'Unsaved/Draft Ready' : 'Synced with Latest'}
      saving={saveDraftMutation.isPending}
      validating={validateMutation.isPending}
      publishing={publishMutation.isPending}
      warnings={warnings}
      validationResult={validationResult}
      onValidate={() => {
        if (scopeType === 'ORGANIZATION' && !organizationId) {
          pushToast({ title: 'Select target organization first', variant: 'warning' });
          return;
        }
        validateMutation.mutate();
      }}
      onSaveDraft={() => {
        if (scopeType === 'ORGANIZATION' && !organizationId) {
          pushToast({ title: 'Select an organization first', variant: 'warning' });
          return;
        }
        saveDraftMutation.mutate();
      }}
      onPublish={() => {
        if (scopeType === 'ORGANIZATION' && !organizationId) {
          pushToast({ title: 'Select an organization first', variant: 'warning' });
          return;
        }
        setPublishOpen(true);
      }}
      outlinePane={
        <div className="space-y-4">
          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Configuration Scope
            </label>
            <select
              value={scopeType}
              onChange={(e) => setScopeType(e.target.value as 'GLOBAL' | 'ORGANIZATION')}
              className="w-full h-9 mt-1.5 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
            >
              <option value="GLOBAL">Global Default (Website + App)</option>
              <option value="ORGANIZATION">Organization Tenant Override</option>
            </select>
          </div>

          {scopeType === 'ORGANIZATION' && (
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Target Organization
              </label>
              <select
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
                className="w-full h-9 mt-1.5 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="">Choose organization...</option>
                {(orgsQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="pt-2 border-t border-[#F0F0F0] space-y-2 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Accessibility Checks
            </p>
            <div className="flex items-center justify-between py-1">
              <span className="text-[#4B5563]">Body Contrast</span>
              <Badge variant={fgRatio >= 4.5 ? 'success' : 'warning'}>{fgRatio}:1</Badge>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-[#4B5563]">Button Contrast</span>
              <Badge variant={btnRatio >= 4.5 ? 'success' : 'warning'}>{btnRatio}:1</Badge>
            </div>
          </div>

          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => setTokens(DEFAULT_BRAND_TOKENS)}
          >
            Reset to Neqtra Defaults
          </Button>
        </div>
      }
      previewPane={
        <ViewportPreviewFrame
          title="Live Token & Surface Preview"
          viewport={viewport}
          onViewportChange={setViewport}
        >
          <ThemeTokenScope tokens={tokens} className="p-5 space-y-5" >
            <div
              className="rounded-xl border p-4 flex items-center justify-between"
              style={{
                backgroundColor: tokens.colors.background,
                borderColor: tokens.colors.border,
                borderRadius: `${tokens.radiusPx}px`,
              }}
            >
              <div className="flex items-center gap-2.5">
                {tokens.lightLogoUrl ? (
                  <img src={tokens.lightLogoUrl} alt={tokens.brandName} className="h-7 w-auto" />
                ) : (
                  <div
                    className="h-7 w-7 flex items-center justify-center font-bold text-xs"
                    style={{
                      backgroundColor: tokens.colors.primary,
                      color: tokens.colors.primaryForeground,
                      borderRadius: `${tokens.radiusPx}px`,
                    }}
                  >
                    {tokens.brandName.slice(0, 1)}
                  </div>
                )}
                <span className="font-bold text-sm" style={{ color: tokens.colors.foreground }}>
                  {tokens.brandName}
                </span>
              </div>
              <span
                className="px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                style={{
                  backgroundColor: tokens.colors.primary,
                  color: tokens.colors.primaryForeground,
                  borderRadius: '9999px',
                }}
              >
                Get Started <ArrowRight className="h-3 w-3" />
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div
                className="sm:col-span-4 p-3 border space-y-2"
                style={{
                  backgroundColor: tokens.colors.sidebarBackground,
                  borderColor: tokens.colors.border,
                  borderRadius: `${tokens.radiusPx}px`,
                }}
              >
                <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: tokens.colors.mutedForeground }}>
                  Customer Sidebar
                </p>
                <div className="px-2.5 py-1.5 rounded-full bg-zinc-200/70 text-xs font-semibold" style={{ color: tokens.colors.foreground }}>
                  Dashboard
                </div>
                <div className="px-2.5 py-1 text-xs" style={{ color: tokens.colors.mutedForeground }}>
                  Unified Inbox
                </div>
                <div className="px-2.5 py-1 text-xs flex items-center gap-1.5" style={{ color: tokens.colors.accent }}>
                  <Sparkles className="h-3 w-3" /> Inbox Agents
                </div>
              </div>

              <div
                className="sm:col-span-8 p-4 border space-y-3"
                style={{
                  backgroundColor: tokens.colors.card,
                  borderColor: tokens.colors.border,
                  borderRadius: `${tokens.radiusPx}px`,
                }}
              >
                <p className="text-[11px] font-semibold inline-flex items-center gap-1" style={{ color: tokens.colors.accent }}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> {tokens.brandTagline}
                </p>
                <h3 className="text-lg font-bold" style={{ color: tokens.colors.foreground }}>
                  {tokens.brandName} Reply Pipeline
                </h3>
                <p className="text-xs" style={{ color: tokens.colors.mutedForeground }}>
                  Typography: {tokens.displayFont} / {tokens.bodyFont} / {tokens.kpiFont}
                </p>
                <div className="flex gap-2">
                  <span
                    className="px-3 py-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: tokens.colors.accent,
                      color: '#FFFFFF',
                      borderRadius: `${tokens.radiusPx}px`,
                    }}
                  >
                    Accent Action
                  </span>
                  <span
                    className="px-3 py-1.5 text-xs font-semibold border"
                    style={{
                      borderColor: tokens.colors.border,
                      color: tokens.colors.foreground,
                      borderRadius: `${tokens.radiusPx}px`,
                    }}
                  >
                    Secondary
                  </span>
                </div>
              </div>
            </div>
          </ThemeTokenScope>
        </ViewportPreviewFrame>
      }
      inspectorPane={
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
            <Palette className="h-4 w-4 text-[#059669]" /> Brand &amp; Token Properties
          </div>
          <Input
            label="Brand Name"
            value={tokens.brandName}
            onChange={(e) => setTokens({ ...tokens, brandName: e.target.value })}
          />
          <Input
            label="Tagline"
            value={tokens.brandTagline}
            onChange={(e) => setTokens({ ...tokens, brandTagline: e.target.value })}
          />
          <Input
            label="Light Logo URL (relative / or https://)"
            value={tokens.lightLogoUrl ?? ''}
            onChange={(e) => setTokens({ ...tokens, lightLogoUrl: e.target.value || null })}
            placeholder="/logo.svg or https://..."
          />

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-medium text-[#111827]">Display Font</label>
              <select
                value={tokens.displayFont}
                onChange={(e) =>
                  setTokens({ ...tokens, displayFont: e.target.value as BrandTokensConfig['displayFont'] })
                }
                className="w-full h-8 mt-1 px-2 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="DM Sans">DM Sans</option>
                <option value="Inter">Inter</option>
                <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#111827]">KPI Serif Font</label>
              <select
                value={tokens.kpiFont}
                onChange={(e) =>
                  setTokens({ ...tokens, kpiFont: e.target.value as BrandTokensConfig['kpiFont'] })
                }
                className="w-full h-8 mt-1 px-2 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="Newsreader">Newsreader</option>
                <option value="Gloock">Gloock</option>
                <option value="DM Sans">DM Sans</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                ['Primary', 'primary'],
                ['Accent Green', 'accent'],
                ['Sidebar Cream', 'sidebarBackground'],
                ['Foreground', 'foreground'],
                ['Border', 'border'],
                ['Background', 'background'],
              ] as const
            ).map(([label, key]) => (
              <div key={key} className="space-y-1">
                <label className="text-[11px] font-medium text-[#4B5563]">{label}</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={tokens.colors[key]}
                    onChange={(e) =>
                      setTokens({ ...tokens, colors: { ...tokens.colors, [key]: e.target.value } })
                    }
                    className="h-8 w-8 rounded border border-[#E5E7EB] p-0.5 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={tokens.colors[key]}
                    onChange={(e) =>
                      setTokens({ ...tokens, colors: { ...tokens.colors, [key]: e.target.value } })
                    }
                    className="w-full h-8 px-2 rounded-lg border border-[#E5E7EB] text-xs font-mono"
                  />
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#111827] flex justify-between">
              <span>Corner Radius</span>
              <span className="font-mono">{tokens.radiusPx}px</span>
            </label>
            <input
              type="range"
              min={0}
              max={20}
              value={tokens.radiusPx}
              onChange={(e) => setTokens({ ...tokens, radiusPx: Number(e.target.value) })}
              className="w-full mt-1"
            />
          </div>
          <Card className="p-2.5 bg-[#FAFAFA] text-[11px] text-[#6B7280]">
            Safe token boundary: CSS custom properties are strictly regex-validated hex/px tokens—no arbitrary CSS or script injection permitted.
          </Card>

          <PublishReleaseModal
            open={publishOpen}
            onClose={() => setPublishOpen(false)}
            loading={publishMutation.isPending}
            domainLabel={`Brand Tokens (${scopeType})`}
            onConfirm={(notes) => publishMutation.mutate(notes)}
          />
        </div>
      }
    />
  );
}
