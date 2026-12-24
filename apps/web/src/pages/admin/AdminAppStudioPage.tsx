import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Eye,
  EyeOff,
  LayoutTemplate,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_APP_EXPERIENCE,
  type AppExperienceConfig,
  type ExperienceScopeType,
  type PlatformAnnouncementDTO,
} from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import {
  PublishReleaseModal,
  StudioWorkspaceFrame,
  ViewportPreviewFrame,
  type PreviewViewport,
  type StudioValidationResult,
} from '../../components/admin/studio/StudioPrimitives';

interface StudioListResp {
  versions: Array<{
    id: string;
    scopeType: ExperienceScopeType;
    organizationId: string | null;
    planId: string | null;
    domain: string;
    slugOrKey: string;
    version: number;
    status: string;
    configJson: AppExperienceConfig;
  }>;
}

export function AdminAppStudioPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [sectionTab, setSectionTab] = useState<'experience' | 'announcements'>('experience');
  const [scopeType, setScopeType] = useState<ExperienceScopeType>('GLOBAL');
  const [organizationId, setOrganizationId] = useState('');
  const [planId, setPlanId] = useState('');
  const [expDraft, setExpDraft] = useState<AppExperienceConfig>(DEFAULT_APP_EXPERIENCE);
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [publishOpen, setPublishOpen] = useState(false);
  const [validationResult, setValidationResult] = useState<StudioValidationResult | null>(null);

  const [annForm, setAnnForm] = useState({
    title: '',
    message: '',
    variant: 'info' as 'info' | 'warning' | 'maintenance',
    scopeType: 'GLOBAL' as ExperienceScopeType,
    organizationId: '',
    planCode: '',
  });

  const orgsQuery = useQuery({
    queryKey: ['admin-tenants-options'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/admin/tenants?limit=500'),
  });

  const plansQuery = useQuery({
    queryKey: ['admin-plans-options'],
    queryFn: () => api.get<Array<{ id: string; code: string; name: string }>>('/admin/plans'),
  });

  const configsQuery = useQuery({
    queryKey: ['admin-studio-app-configs', scopeType, organizationId, planId],
    queryFn: () =>
      api.get<StudioListResp>(
        `/admin/studio/configs?domain=APP_EXPERIENCE&scopeType=${scopeType}${
          scopeType === 'ORGANIZATION' && organizationId ? `&organizationId=${organizationId}` : ''
        }`
      ),
  });

  const announcementsQuery = useQuery({
    queryKey: ['admin-studio-announcements'],
    queryFn: () => api.get<PlatformAnnouncementDTO[]>('/admin/studio/announcements'),
  });

  useEffect(() => {
    const versions = configsQuery.data?.versions ?? [];
    const matched = versions.find(
      (v) =>
        v.scopeType === scopeType &&
        (scopeType !== 'ORGANIZATION' || v.organizationId === organizationId) &&
        (scopeType !== 'PLAN' || v.planId === planId)
    );
    if (matched?.configJson) {
      setExpDraft(matched.configJson);
    } else {
      setExpDraft(DEFAULT_APP_EXPERIENCE);
    }
  }, [configsQuery.data, scopeType, organizationId, planId]);

  const validateScopeSelected = (): boolean => {
    if (scopeType === 'ORGANIZATION' && !organizationId) {
      pushToast({ title: 'Select target organization first', variant: 'warning' });
      return false;
    }
    if (scopeType === 'PLAN' && !planId) {
      pushToast({ title: 'Select target plan first', variant: 'warning' });
      return false;
    }
    return true;
  };

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/studio/configs/draft', {
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
        planId: scopeType === 'PLAN' ? planId : null,
        domain: 'APP_EXPERIENCE',
        slugOrKey: 'default',
        configJson: expDraft,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-studio-app-configs'] });
      pushToast({ title: 'Customer app draft saved', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Save failed', variant: 'error' }),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
        planId: scopeType === 'PLAN' ? planId : null,
        domain: 'APP_EXPERIENCE',
        slugOrKey: 'default',
        configJson: expDraft,
      });
      return api.post<StudioValidationResult>(`/admin/studio/configs/${draft.version.id}/validate`, {});
    },
    onSuccess: (res) => {
      setValidationResult(res);
      pushToast({
        title: res.valid ? 'App experience valid' : 'Validation issues found',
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
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? organizationId : null,
        planId: scopeType === 'PLAN' ? planId : null,
        domain: 'APP_EXPERIENCE',
        slugOrKey: 'default',
        configJson: expDraft,
        releaseNotes,
      });
      return api.post(`/admin/studio/configs/${draft.version.id}/publish`, { releaseNotes });
    },
    onSuccess: () => {
      setPublishOpen(false);
      void qc.invalidateQueries({ queryKey: ['admin-studio-app-configs'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
      pushToast({ title: 'Customer app experience published', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Publish failed', variant: 'error' }),
  });

  const createAnnouncementMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/studio/announcements', {
        scopeType: annForm.scopeType,
        organizationId: annForm.scopeType === 'ORGANIZATION' ? annForm.organizationId || null : null,
        planCode: annForm.scopeType === 'PLAN' ? annForm.planCode || null : null,
        title: annForm.title,
        message: annForm.message,
        variant: annForm.variant,
        isActive: true,
      }),
    onSuccess: () => {
      setAnnForm({ title: '', message: '', variant: 'info', scopeType: 'GLOBAL', organizationId: '', planCode: '' });
      void qc.invalidateQueries({ queryKey: ['admin-studio-announcements'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
      pushToast({ title: 'Customer announcement published', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed', variant: 'error' }),
  });

  const toggleAnnouncementMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.patch(`/admin/studio/announcements/${id}`, { isActive }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-studio-announcements'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
    },
  });

  const deleteAnnouncementMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/studio/announcements/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-studio-announcements'] });
      void qc.invalidateQueries({ queryKey: ['auth-runtime'] });
    },
  });

  const moveWidget = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= expDraft.dashboard.widgets.length) return;
    const copy = [...expDraft.dashboard.widgets];
    const [w] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, w!);
    setExpDraft({
      ...expDraft,
      dashboard: {
        ...expDraft.dashboard,
        widgets: copy.map((item, i) => ({ ...item, order: i })),
      },
    });
  };

  if (sectionTab === 'announcements') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-display font-bold text-[#111827]">
              Customer Announcements &amp; Broadcasts
            </h1>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Publish global, plan-scoped, or tenant-specific customer banners rendered directly inside the customer workspace.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setSectionTab('experience')}>
            Back to App Layout Editor
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-4 p-4 space-y-3">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#059669]" /> New Announcement
            </h3>
            <div>
              <label className="text-xs font-medium">Scope</label>
              <select
                value={annForm.scopeType}
                onChange={(e) => setAnnForm({ ...annForm, scopeType: e.target.value as ExperienceScopeType })}
                className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="GLOBAL">Global (All Tenants)</option>
                <option value="PLAN">Plan Cohort</option>
                <option value="ORGANIZATION">Specific Organization</option>
              </select>
            </div>
            {annForm.scopeType === 'ORGANIZATION' && (
              <select
                value={annForm.organizationId}
                onChange={(e) => setAnnForm({ ...annForm, organizationId: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="">Select organization...</option>
                {(orgsQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            )}
            {annForm.scopeType === 'PLAN' && (
              <select
                value={annForm.planCode}
                onChange={(e) => setAnnForm({ ...annForm, planCode: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="">Select plan...</option>
                {(plansQuery.data ?? []).map((p) => (
                  <option key={p.id} value={p.code}>{p.name}</option>
                ))}
              </select>
            )}
            <Input
              label="Headline"
              value={annForm.title}
              onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
              placeholder="New Smartlead Sync Engine"
            />
            <div>
              <label className="text-xs font-medium">Severity</label>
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
              placeholder="Customer-facing banner details..."
              className="w-full p-2.5 rounded-lg border border-[#E5E7EB] text-xs"
            />
            <Button
              size="sm"
              loading={createAnnouncementMutation.isPending}
              disabled={annForm.title.trim().length < 2 || annForm.message.trim().length < 2}
              onClick={() => createAnnouncementMutation.mutate()}
            >
              <Plus className="h-3.5 w-3.5" /> Publish Announcement
            </Button>
          </Card>

          <Card className="lg:col-span-8 p-4">
            <h3 className="text-sm font-semibold mb-3">Active &amp; Historical Announcements</h3>
            <div className="divide-y divide-[#F0F0F0] text-xs">
              {(announcementsQuery.data ?? []).length === 0 ? (
                <p className="text-[#6B7280] py-6 text-center">No customer announcements configured.</p>
              ) : (
                (announcementsQuery.data ?? []).map((a) => (
                  <div key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-[#111827]">{a.title}</span>
                        <Badge variant="brand">{a.scopeType}</Badge>
                        <Badge variant={a.isActive ? 'success' : 'neutral'}>
                          {a.isActive ? 'Active' : 'Paused'}
                        </Badge>
                      </div>
                      <p className="text-[#6B7280] mt-0.5">{a.message}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => toggleAnnouncementMutation.mutate({ id: a.id, isActive: !a.isActive })}
                      >
                        {a.isActive ? 'Pause' : 'Activate'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => deleteAnnouncementMutation.mutate(a.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSectionTab('experience')}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] text-white border border-[#111827]"
        >
          Sidebar, Dashboard &amp; Onboarding
        </button>
        <button
          type="button"
          onClick={() => setSectionTab('announcements')}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-[#4B5563] border border-[#E5E7EB] hover:text-[#111827]"
        >
          Customer Announcements ({announcementsQuery.data?.length ?? 0})
        </button>
      </div>

      <StudioWorkspaceFrame
        title="Application Experience Studio"
        subtitle="Configure customer sidebar navigation, dashboard widget order, onboarding checklist copy, and empty states globally, by plan, or per tenant."
        scopeBadge={<Badge variant="brand">{scopeType}</Badge>}
        saving={saveDraftMutation.isPending}
        validating={validateMutation.isPending}
        publishing={publishMutation.isPending}
        validationResult={validationResult}
        onValidate={() => {
          if (validateScopeSelected()) validateMutation.mutate();
        }}
        onSaveDraft={() => {
          if (validateScopeSelected()) saveDraftMutation.mutate();
        }}
        onPublish={() => {
          if (validateScopeSelected()) setPublishOpen(true);
        }}
        outlinePane={
          <div className="space-y-4">
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Target Scope
              </label>
              <select
                value={scopeType}
                onChange={(e) => setScopeType(e.target.value as ExperienceScopeType)}
                className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="GLOBAL">Global Default</option>
                <option value="PLAN">Plan Default Override</option>
                <option value="ORGANIZATION">Organization Override</option>
              </select>
            </div>

            {scopeType === 'ORGANIZATION' && (
              <select
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="">Choose organization...</option>
                {(orgsQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            )}

            {scopeType === 'PLAN' && (
              <select
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
              >
                <option value="">Choose plan...</option>
                {(plansQuery.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}

            <div className="border-t border-[#F0F0F0] pt-3 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Dashboard Widgets ({expDraft.dashboard.widgets.length})
              </p>
              {expDraft.dashboard.widgets.map((w, idx) => (
                <div
                  key={w.key}
                  className="p-2 rounded-lg border border-[#E5E7EB] text-xs flex items-center justify-between gap-1"
                >
                  <span className="truncate font-medium">{w.title}</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button type="button" onClick={() => moveWidget(idx, -1)} className="p-1 text-[#6B7280]">
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button type="button" onClick={() => moveWidget(idx, 1)} className="p-1 text-[#6B7280]">
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const copy = [...expDraft.dashboard.widgets];
                        copy[idx] = { ...w, visible: !w.visible };
                        setExpDraft({ ...expDraft, dashboard: { ...expDraft.dashboard, widgets: copy } });
                      }}
                      className="p-1"
                    >
                      {w.visible ? <Eye className="h-3 w-3 text-[#059669]" /> : <EyeOff className="h-3 w-3 text-[#9CA3AF]" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <Button variant="secondary" size="sm" className="w-full" onClick={() => setExpDraft(DEFAULT_APP_EXPERIENCE)}>
              Reset App Defaults
            </Button>
          </div>
        }
        previewPane={
          <ViewportPreviewFrame
            title="Customer Workspace Simulation"
            viewport={viewport}
            onViewportChange={setViewport}
          >
            <div className="grid grid-cols-12 min-h-[420px] text-xs">
              <div className="col-span-4 bg-[#FAFAFA] border-r border-[#E5E7EB] p-3 space-y-1.5">
                {expDraft.onboarding.checklistVisible && (
                  <div className="p-2 rounded-lg bg-white border border-[#E5E7EB] mb-2">
                    <p className="font-semibold text-[11px]">{expDraft.onboarding.checklistTitle}</p>
                    <p className="text-[10px] text-[#6B7280]">{expDraft.onboarding.steps.length} steps</p>
                  </div>
                )}
                {expDraft.navigation
                  .filter((n) => n.visible)
                  .slice(0, 9)
                  .map((n, i) => (
                    <div
                      key={n.route}
                      className={`px-2.5 py-1.5 rounded-full flex items-center justify-between ${
                        i === 0 ? 'bg-zinc-200/70 font-semibold' : 'text-[#374151]'
                      }`}
                    >
                      <span className="truncate">{n.label}</span>
                      {n.badge && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#111827] text-white text-[9px]">
                          {n.badge}
                        </span>
                      )}
                    </div>
                  ))}
              </div>
              <div className="col-span-8 p-4 space-y-3 bg-white">
                <div className="p-3 rounded-xl border border-[#E5E7EB] bg-[#F8F9FB]">
                  <p className="font-bold text-sm text-[#111827]">{expDraft.dashboard.setupHeroTitle}</p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">{expDraft.dashboard.setupHeroSubtitle}</p>
                </div>
                <div className="space-y-2">
                  {expDraft.dashboard.widgets
                    .filter((w) => w.visible)
                    .map((w) => (
                      <div
                        key={w.key}
                        className="p-3 rounded-lg border border-[#E5E7EB] flex items-center justify-between"
                      >
                        <span className="font-semibold text-[#111827]">{w.title}</span>
                        <Badge variant="neutral">{w.key}</Badge>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </ViewportPreviewFrame>
        }
        inspectorPane={
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
              <LayoutTemplate className="h-4 w-4 text-[#059669]" /> Navigation &amp; Copy Properties
            </div>

            <div className="space-y-2 border-b border-[#F0F0F0] pb-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Sidebar Route Visibility &amp; Labels
              </p>
              <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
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
                    <span className="font-mono text-[10px] text-[#9CA3AF] truncate w-20">{item.route}</span>
                  </div>
                ))}
              </div>
            </div>

            <Input
              label="Setup Hero Heading"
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
              label="Empty State CTA Label"
              value={expDraft.dashboard.emptyStateCtaLabel}
              onChange={(e) =>
                setExpDraft({
                  ...expDraft,
                  dashboard: { ...expDraft.dashboard, emptyStateCtaLabel: e.target.value },
                })
              }
            />
            <Input
              label="Onboarding Checklist Title"
              value={expDraft.onboarding.checklistTitle}
              onChange={(e) =>
                setExpDraft({
                  ...expDraft,
                  onboarding: { ...expDraft.onboarding, checklistTitle: e.target.value },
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
              Show Sidebar Setup Checklist
            </label>
          </div>
        }
      />

      <PublishReleaseModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        loading={publishMutation.isPending}
        domainLabel={`App Experience (${scopeType})`}
        onConfirm={(notes) => publishMutation.mutate(notes)}
      />
    </div>
  );
}
