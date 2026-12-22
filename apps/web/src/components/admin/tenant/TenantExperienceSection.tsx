import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Eye,
  EyeOff,
  Palette,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_APP_EXPERIENCE,
  DEFAULT_BRAND_TOKENS,
  contrastRatio,
  type AppExperienceConfig,
  type BrandTokensConfig,
  type EffectiveAppExperienceDTO,
  type PlatformAnnouncementDTO,
} from '@neqtra/types';
import { api, ApiClientError } from '../../../lib/api';
import { useToastStore } from '../../../store/toast';
import { Badge, Card } from '../../ui/Primitives';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { ThemeTokenScope } from '../../experience/ThemeTokenProvider';
import {
  PublishReleaseModal,
  StudioWorkspaceFrame,
  ViewportPreviewFrame,
  type PreviewViewport,
  type StudioValidationResult,
} from '../studio/StudioPrimitives';
import type { TenantDetailDTO } from './types';

interface StudioVersionDTO {
  id: string;
  domain: 'BRAND_TOKENS' | 'APP_EXPERIENCE';
  version: number;
  status: string;
  releaseNotes: string | null;
  configJson: unknown;
  createdAt: string;
}

export function TenantExperienceSection({ org }: { org: TenantDetailDTO }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [subTab, setSubTab] = useState<'brand' | 'layout' | 'announcements'>('brand');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [brandDraft, setBrandDraft] = useState<BrandTokensConfig>(DEFAULT_BRAND_TOKENS);
  const [expDraft, setExpDraft] = useState<AppExperienceConfig>(DEFAULT_APP_EXPERIENCE);
  const [validationResult, setValidationResult] = useState<StudioValidationResult | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);

  const [annForm, setAnnForm] = useState({
    title: '',
    message: '',
    variant: 'info' as 'info' | 'warning' | 'maintenance',
  });

  const effectiveQuery = useQuery({
    queryKey: ['admin-tenant-effective-exp', org.id],
    queryFn: () =>
      api.get<{ effective: EffectiveAppExperienceDTO }>(`/admin/studio/effective/${org.id}`),
  });

  const configsQuery = useQuery({
    queryKey: ['admin-tenant-studio-versions', org.id],
    queryFn: () =>
      api.get<{ versions: StudioVersionDTO[] }>(
        `/admin/studio/configs?scopeType=ORGANIZATION&organizationId=${org.id}`
      ),
  });

  const announcementsQuery = useQuery({
    queryKey: ['admin-studio-announcements'],
    queryFn: () => api.get<PlatformAnnouncementDTO[]>('/admin/studio/announcements'),
  });

  useEffect(() => {
    const eff = effectiveQuery.data?.effective;
    if (!eff) return;
    setBrandDraft(eff.brandTokens ?? DEFAULT_BRAND_TOKENS);
    setExpDraft(eff.appExperience ?? DEFAULT_APP_EXPERIENCE);
    setValidationResult(null);
  }, [org.id, effectiveQuery.data]);

  const activeDomain = subTab === 'brand' ? 'BRAND_TOKENS' : 'APP_EXPERIENCE';
  const activePayload = subTab === 'brand' ? brandDraft : expDraft;

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-tenant-effective-exp', org.id] });
    void qc.invalidateQueries({ queryKey: ['admin-tenant-studio-versions', org.id] });
    void qc.invalidateQueries({ queryKey: ['admin-tenant-releases', org.id] });
    void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
  };

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
        domain: activeDomain,
        slugOrKey: 'default',
        configJson: activePayload,
      }),
    onSuccess: () => {
      invalidateAll();
      pushToast({ title: `Saved ${org.name} ${activeDomain} draft`, variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Save draft failed', variant: 'error' }),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
        domain: activeDomain,
        slugOrKey: 'default',
        configJson: activePayload,
      });
      return api.post<StudioValidationResult>(`/admin/studio/configs/${draft.version.id}/validate`, {});
    },
    onSuccess: (res) => {
      setValidationResult(res);
      pushToast({
        title: res.valid ? 'Tenant configuration validated cleanly' : 'Validation failed',
        variant: res.valid ? 'success' : 'error',
      });
    },
    onError: (e) => {
      const msg = e instanceof ApiClientError ? e.message : 'Validation failed';
      setValidationResult({ valid: false, errors: [msg], warnings: [] });
      pushToast({ title: msg, variant: 'error' });
    },
  });

  const publishMutation = useMutation({
    mutationFn: async (releaseNotes: string) => {
      const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
        domain: activeDomain,
        slugOrKey: 'default',
        configJson: activePayload,
        releaseNotes,
      });
      return api.post(`/admin/studio/configs/${draft.version.id}/publish`, { releaseNotes });
    },
    onSuccess: () => {
      setPublishOpen(false);
      invalidateAll();
      pushToast({ title: `Published ${activeDomain} override for ${org.name}`, variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Publish failed', variant: 'error' }),
  });

  const rollbackMutation = useMutation({
    mutationFn: (versionId: string) =>
      api.post(`/admin/studio/configs/${versionId}/rollback`, {
        reason: `Rolled back from Tenant Control (${org.name})`,
      }),
    onSuccess: () => {
      invalidateAll();
      pushToast({ title: 'Tenant experience rolled back & audited', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Rollback failed', variant: 'error' }),
  });

  const createAnnouncementMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/studio/announcements', {
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
        title: annForm.title,
        message: annForm.message,
        variant: annForm.variant,
        dismissible: true,
        isActive: true,
      }),
    onSuccess: () => {
      setAnnForm({ title: '', message: '', variant: 'info' });
      void qc.invalidateQueries({ queryKey: ['admin-studio-announcements'] });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-effective-exp', org.id] });
      pushToast({ title: 'Organization announcement published', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Announcement creation failed', variant: 'error' }),
  });

  const deleteAnnouncementMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/studio/announcements/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-studio-announcements'] });
      void qc.invalidateQueries({ queryKey: ['admin-tenant-effective-exp', org.id] });
    },
  });

  const orgAnnouncements = (announcementsQuery.data ?? []).filter(
    (a) => a.scopeType === 'ORGANIZATION' && a.organizationId === org.id
  );

  const brandContrast = contrastRatio(brandDraft.colors.foreground, brandDraft.colors.background);
  const ctaContrast = contrastRatio(brandDraft.colors.primaryForeground, brandDraft.colors.primary);
  const warnings: string[] = [];
  if (brandContrast < 4.5) warnings.push(`Body contrast ratio ${brandContrast}:1 is below WCAG AA (4.5:1)`);
  if (ctaContrast < 4.5) warnings.push(`Primary button contrast ratio ${ctaContrast}:1 is below 4.5:1`);

  const moveWidget = (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= expDraft.dashboard.widgets.length) return;
    const copy = [...expDraft.dashboard.widgets];
    const [item] = copy.splice(idx, 1);
    copy.splice(next, 0, item!);
    setExpDraft({
      ...expDraft,
      dashboard: {
        ...expDraft.dashboard,
        widgets: copy.map((w, i) => ({ ...w, order: i })),
      },
    });
  };

  const domainHistory = (configsQuery.data?.versions ?? []).filter((v) => v.domain === activeDomain);
  const resolvedBrandSource = effectiveQuery.data?.effective?.resolvedSources?.brandTokens ?? 'DEFAULT';
  const resolvedAppSource = effectiveQuery.data?.effective?.resolvedSources?.appExperience ?? 'DEFAULT';

  const previewNode = (
    <ViewportPreviewFrame
      title={`Effective Preview (${org.name})`}
      viewport={viewport}
      onViewportChange={setViewport}
    >
      <ThemeTokenScope tokens={brandDraft} className="text-xs">
        {orgAnnouncements
          .filter((a) => a.isActive)
          .slice(0, 1)
          .map((a) => (
            <div
              key={a.id}
              className="px-3 py-1.5 bg-[#111827] text-white text-[11px] flex items-center justify-between"
            >
              <span>
                <strong>{a.title}:</strong> {a.message}
              </span>
              <Badge variant="neutral">ORG</Badge>
            </div>
          ))}
        <div className="grid grid-cols-12 min-h-[420px]">
          <div
            className="col-span-4 border-r p-3 space-y-1.5"
            style={{
              backgroundColor: brandDraft.colors.sidebarBackground,
              borderColor: brandDraft.colors.border,
            }}
          >
            <div className="flex items-center gap-2 pb-2 border-b mb-2" style={{ borderColor: brandDraft.colors.border }}>
              {brandDraft.lightLogoUrl ? (
                <img
                  src={brandDraft.lightLogoUrl}
                  alt={brandDraft.brandName}
                  className="h-5 w-auto object-contain"
                />
              ) : (
                <div
                  className="h-5 w-5 rounded flex items-center justify-center text-[10px] font-bold"
                  style={{
                    backgroundColor: brandDraft.colors.primary,
                    color: brandDraft.colors.primaryForeground,
                  }}
                >
                  {brandDraft.brandName.slice(0, 1).toUpperCase()}
                </div>
              )}
              <span className="font-bold text-xs truncate">{brandDraft.brandName}</span>
            </div>
            {expDraft.navigation
              .filter((n) => n.visible)
              .map((n) => (
                <div
                  key={n.route}
                  className="px-2 py-1 rounded text-[11px] flex items-center justify-between"
                  style={
                    n.route === '/app'
                      ? {
                          backgroundColor: brandDraft.colors.primary,
                          color: brandDraft.colors.primaryForeground,
                        }
                      : undefined
                  }
                >
                  <span className="truncate">{n.label}</span>
                  {n.badge && (
                    <span className="px-1.5 py-0.5 rounded-full bg-black/15 text-[9px]">{n.badge}</span>
                  )}
                </div>
              ))}
          </div>

          <div
            className="col-span-8 p-4 space-y-3"
            style={{
              backgroundColor: brandDraft.colors.background,
              color: brandDraft.colors.foreground,
            }}
          >
            <div
              className="p-3 border"
              style={{
                borderRadius: `${brandDraft.radiusPx}px`,
                borderColor: brandDraft.colors.border,
                backgroundColor: brandDraft.colors.card,
              }}
            >
              <p className="font-bold text-sm">{expDraft.dashboard.setupHeroTitle}</p>
              <p className="text-[11px] mt-0.5" style={{ color: brandDraft.colors.mutedForeground }}>
                {expDraft.dashboard.setupHeroSubtitle}
              </p>
            </div>

            <div className="space-y-2">
              {expDraft.dashboard.widgets
                .filter((w) => w.visible)
                .map((w) => (
                  <div
                    key={w.key}
                    className="p-2.5 border flex items-center justify-between"
                    style={{
                      borderRadius: `${brandDraft.radiusPx}px`,
                      borderColor: brandDraft.colors.border,
                      backgroundColor: brandDraft.colors.card,
                    }}
                  >
                    <span className="font-semibold text-[11px]">{w.title}</span>
                    <Badge variant="neutral">{w.key}</Badge>
                  </div>
                ))}
            </div>

            <div
              className="p-3 border text-center space-y-1.5"
              style={{
                borderRadius: `${brandDraft.radiusPx}px`,
                borderColor: brandDraft.colors.border,
              }}
            >
              <p className="font-semibold text-xs">{expDraft.dashboard.emptyStateTitle}</p>
              <p className="text-[11px]" style={{ color: brandDraft.colors.mutedForeground }}>
                {expDraft.dashboard.emptyStateDescription}
              </p>
              <span
                className="inline-block px-3 py-1 rounded text-[11px] font-semibold"
                style={{
                  backgroundColor: brandDraft.colors.primary,
                  color: brandDraft.colors.primaryForeground,
                }}
              >
                {expDraft.dashboard.emptyStateCtaLabel}
              </span>
            </div>
          </div>
        </div>
      </ThemeTokenScope>
    </ViewportPreviewFrame>
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#111827]">Active Precedence Resolution:</span>
          <Badge variant={resolvedBrandSource === 'ORGANIZATION' ? 'brand' : 'neutral'}>
            Brand Tokens: {resolvedBrandSource}
          </Badge>
          <Badge variant={resolvedAppSource === 'ORGANIZATION' ? 'brand' : 'neutral'}>
            App Layout: {resolvedAppSource}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'brand' as const, label: 'Branding & Theme' },
            { id: 'layout' as const, label: 'Sidebar, Widgets & Empty States' },
            { id: 'announcements' as const, label: `Announcements (${orgAnnouncements.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                subTab === t.id
                  ? 'bg-[#111827] text-white border-[#111827]'
                  : 'bg-[#FAFAFA] text-[#4B5563] border-[#E5E7EB] hover:text-[#111827]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'announcements' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
              <Bell className="h-4 w-4 text-[#059669]" /> Publish Tenant Announcement
            </div>
            <Input
              label="Headline"
              placeholder="Scheduled workspace webhook migration"
              value={annForm.title}
              onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
            />
            <div>
              <label className="text-xs font-medium text-[#111827]">Severity Variant</label>
              <select
                value={annForm.variant}
                onChange={(e) =>
                  setAnnForm({ ...annForm, variant: e.target.value as 'info' | 'warning' | 'maintenance' })
                }
                className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="maintenance">Maintenance</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={annForm.message}
              onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
              placeholder="Visible only inside this organization's authenticated app..."
              className="w-full p-2.5 rounded-lg border border-[#E5E7EB] text-xs"
            />
            <Button
              size="sm"
              loading={createAnnouncementMutation.isPending}
              disabled={annForm.title.trim().length < 2 || annForm.message.trim().length < 2}
              onClick={() => createAnnouncementMutation.mutate()}
            >
              <Plus className="h-3.5 w-3.5" /> Publish to {org.name}
            </Button>
          </Card>

          <Card className="lg:col-span-7 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[#111827]">Organization Announcements</h3>
            {orgAnnouncements.length === 0 ? (
              <p className="text-xs text-[#6B7280] py-6 text-center">
                No organization-specific announcements active.
              </p>
            ) : (
              <div className="divide-y divide-[#F0F0F0] text-xs">
                {orgAnnouncements.map((a) => (
                  <div key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#111827]">{a.title}</p>
                      <p className="text-[#6B7280]">{a.message}</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => deleteAnnouncementMutation.mutate(a.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : (
        <StudioWorkspaceFrame
          title={subTab === 'brand' ? `Tenant Branding — ${org.name}` : `Tenant App Experience — ${org.name}`}
          subtitle="Organization-scoped overrides sit cleanly on top of Plan and Global defaults with audited versioning and instant rollback."
          scopeBadge={<Badge variant="brand">ORGANIZATION</Badge>}
          saving={saveDraftMutation.isPending}
          validating={validateMutation.isPending}
          publishing={publishMutation.isPending}
          warnings={subTab === 'brand' ? warnings : []}
          validationResult={validationResult}
          onValidate={() => validateMutation.mutate()}
          onSaveDraft={() => saveDraftMutation.mutate()}
          onPublish={() => setPublishOpen(true)}
          outlinePane={
            subTab === 'brand' ? (
              <div className="space-y-3 text-xs">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Organization Version History
                </p>
                {domainHistory.length === 0 ? (
                  <p className="text-[#6B7280]">Inheriting Plan/Global defaults. Save a draft to create v1.</p>
                ) : (
                  <div className="space-y-1.5">
                    {domainHistory.slice(0, 6).map((v) => (
                      <div key={v.id} className="p-2 rounded-lg border border-[#E5E7EB] flex items-center justify-between gap-1">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold">v{v.version} · {v.status}</p>
                          <p className="text-[10px] text-[#6B7280] truncate">{v.releaseNotes ?? 'Snapshot'}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Rollback to this snapshot"
                          loading={rollbackMutation.isPending}
                          onClick={() => rollbackMutation.mutate(v.id)}
                        >
                          <RotateCcw className="h-3 w-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Widget Ordering &amp; Visibility
                </p>
                <div className="space-y-1.5">
                  {expDraft.dashboard.widgets.map((w, idx) => (
                    <div
                      key={w.key}
                      className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-xs"
                    >
                      <span className={`truncate font-medium ${!w.visible ? 'opacity-40 line-through' : ''}`}>
                        {w.title}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const copy = [...expDraft.dashboard.widgets];
                            copy[idx] = { ...w, visible: !w.visible };
                            setExpDraft({ ...expDraft, dashboard: { ...expDraft.dashboard, widgets: copy } });
                          }}
                          className="p-1 text-[#6B7280] hover:text-[#111827]"
                        >
                          {w.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                        </button>
                        <button type="button" onClick={() => moveWidget(idx, -1)} className="p-1 text-[#6B7280]">
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button type="button" onClick={() => moveWidget(idx, 1)} className="p-1 text-[#6B7280]">
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#F0F0F0] space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    Org Override History
                  </p>
                  {domainHistory.slice(0, 4).map((v) => (
                    <div key={v.id} className="p-2 rounded-lg border border-[#E5E7EB] flex items-center justify-between text-xs">
                      <span className="font-mono">v{v.version} · {v.status}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => rollbackMutation.mutate(v.id)}
                      >
                        <RotateCcw className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
          previewPane={previewNode}
          inspectorPane={
            subTab === 'brand' ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <Palette className="h-4 w-4 text-[#059669]" /> Tenant Brand Properties
                </div>
                <Input
                  label="Tenant Workspace Brand Name"
                  value={brandDraft.brandName}
                  onChange={(e) => setBrandDraft({ ...brandDraft, brandName: e.target.value })}
                />
                <Input
                  label="Light Logo URL (HTTPS / relative)"
                  placeholder="https://cdn.example.com/logo.svg"
                  value={brandDraft.lightLogoUrl ?? ''}
                  onChange={(e) => setBrandDraft({ ...brandDraft, lightLogoUrl: e.target.value || null })}
                />
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['Primary CTA', 'primary'],
                      ['CTA Label', 'primaryForeground'],
                      ['Accent', 'accent'],
                      ['Sidebar Bg', 'sidebarBackground'],
                      ['Surface Bg', 'background'],
                      ['Text Color', 'foreground'],
                    ] as const
                  ).map(([label, key]) => (
                    <div key={key}>
                      <label className="text-[11px] font-medium text-[#4B5563]">{label}</label>
                      <div className="flex items-center gap-1.5 mt-1">
                        <input
                          type="color"
                          value={brandDraft.colors[key]}
                          onChange={(e) =>
                            setBrandDraft({
                              ...brandDraft,
                              colors: { ...brandDraft.colors, [key]: e.target.value },
                            })
                          }
                          className="h-8 w-8 rounded border border-[#E5E7EB] p-0.5 bg-white cursor-pointer"
                        />
                        <input
                          type="text"
                          value={brandDraft.colors[key]}
                          onChange={(e) =>
                            setBrandDraft({
                              ...brandDraft,
                              colors: { ...brandDraft.colors, [key]: e.target.value },
                            })
                          }
                          className="flex-1 h-8 px-2 rounded border border-[#E5E7EB] text-[11px] font-mono min-w-0"
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <Input
                  label="Border Radius (px)"
                  type="number"
                  min={0}
                  max={24}
                  value={String(brandDraft.radiusPx)}
                  onChange={(e) => setBrandDraft({ ...brandDraft, radiusPx: Number(e.target.value) || 0 })}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-[#111827]">
                  Tenant Sidebar, Empty States &amp; Onboarding
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 border-b border-[#F0F0F0] pb-2">
                  {expDraft.navigation.map((item, idx) => (
                    <div key={item.route} className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={item.visible}
                        onChange={(e) => {
                          const copy = [...expDraft.navigation];
                          copy[idx] = { ...item, visible: e.target.checked };
                          setExpDraft({ ...expDraft, navigation: copy });
                        }}
                      />
                      <input
                        type="text"
                        value={item.label}
                        onChange={(e) => {
                          const copy = [...expDraft.navigation];
                          copy[idx] = { ...item, label: e.target.value };
                          setExpDraft({ ...expDraft, navigation: copy });
                        }}
                        className="flex-1 h-7 px-2 rounded border border-[#E5E7EB] text-xs"
                      />
                    </div>
                  ))}
                </div>
                <Input
                  label="Hero Title"
                  value={expDraft.dashboard.setupHeroTitle}
                  onChange={(e) =>
                    setExpDraft({
                      ...expDraft,
                      dashboard: { ...expDraft.dashboard, setupHeroTitle: e.target.value },
                    })
                  }
                />
                <Input
                  label="Empty State Headline"
                  value={expDraft.dashboard.emptyStateTitle}
                  onChange={(e) =>
                    setExpDraft({
                      ...expDraft,
                      dashboard: { ...expDraft.dashboard, emptyStateTitle: e.target.value },
                    })
                  }
                />
                <Input
                  label="Empty State Description"
                  value={expDraft.dashboard.emptyStateDescription}
                  onChange={(e) =>
                    setExpDraft({
                      ...expDraft,
                      dashboard: { ...expDraft.dashboard, emptyStateDescription: e.target.value },
                    })
                  }
                />
                <Input
                  label="Empty State CTA"
                  value={expDraft.dashboard.emptyStateCtaLabel}
                  onChange={(e) =>
                    setExpDraft({
                      ...expDraft,
                      dashboard: { ...expDraft.dashboard, emptyStateCtaLabel: e.target.value },
                    })
                  }
                />
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={expDraft.onboarding.checklistVisible}
                    onChange={(e) =>
                      setExpDraft({
                        ...expDraft,
                        onboarding: { ...expDraft.onboarding, checklistVisible: e.target.checked },
                      })
                    }
                  />
                  Show Sidebar Onboarding Checklist
                </label>
              </div>
            )
          }
        />
      )}

      <PublishReleaseModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        loading={publishMutation.isPending}
        domainLabel={`${org.name} (${activeDomain})`}
        onConfirm={(notes) => publishMutation.mutate(notes)}
      />
    </div>
  );
}
