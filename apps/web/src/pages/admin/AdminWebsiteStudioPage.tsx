import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_WEBSITE_HOME_PAGE,
  DEFAULT_WEBSITE_NAV,
  type WebsiteNavConfig,
  type WebsitePageConfig,
  type WebsiteSectionBlock,
  type WebsiteSectionType,
} from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PublicSectionRenderer } from '../../components/cms/PublicSectionRenderer';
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
    domain: string;
    slugOrKey: string;
    version: number;
    status: string;
    configJson: unknown;
  }>;
}

export function AdminWebsiteStudioPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [tab, setTab] = useState<'pages' | 'navigation' | 'media'>('pages');
  const [selectedSlug, setSelectedSlug] = useState('home');
  const [newSlug, setNewSlug] = useState('');
  const [pageDraft, setPageDraft] = useState<WebsitePageConfig>(DEFAULT_WEBSITE_HOME_PAGE);
  const [selectedSectionIdx, setSelectedSectionIdx] = useState(0);
  const [navDraft, setNavDraft] = useState<WebsiteNavConfig>(DEFAULT_WEBSITE_NAV);
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [validationResult, setValidationResult] = useState<StudioValidationResult | null>(null);

  const [mediaForm, setMediaForm] = useState({ filename: '', publicUrl: '', altText: '' });

  const configsQuery = useQuery({
    queryKey: ['admin-studio-website-configs'],
    queryFn: () => api.get<StudioListResp>('/admin/studio/configs?scopeType=GLOBAL'),
  });

  const mediaQuery = useQuery({
    queryKey: ['admin-studio-media'],
    queryFn: () =>
      api.get<{
        assets: Array<{ id: string; filename: string; publicUrl: string; altText: string }>;
        storageConfigured: boolean;
      }>('/admin/studio/media'),
  });

  useEffect(() => {
    const versions = configsQuery.data?.versions ?? [];
    const navLatest = versions.find((v) => v.domain === 'WEBSITE_NAV');
    if (navLatest) setNavDraft(navLatest.configJson as WebsiteNavConfig);

    const pageLatest = versions.find(
      (v) => v.domain === 'WEBSITE_PAGE' && v.slugOrKey === selectedSlug
    );
    if (pageLatest) {
      setPageDraft(pageLatest.configJson as WebsitePageConfig);
      setSavedDraftId(pageLatest.status === 'DRAFT' ? pageLatest.id : null);
    } else if (selectedSlug === 'home') {
      setPageDraft(DEFAULT_WEBSITE_HOME_PAGE);
      setSavedDraftId(null);
    } else {
      setPageDraft({
        slug: selectedSlug,
        title: `${selectedSlug.charAt(0).toUpperCase() + selectedSlug.slice(1)} Page`,
        seo: {
          metaTitle: `${selectedSlug} | Neqtra AI`,
          metaDescription: 'Custom Neqtra AI marketing page',
        },
        sections: [
          {
            id: `${selectedSlug}-hero`,
            type: 'hero_centered',
            visible: true,
            eyebrow: 'NEQTRA AI',
            heading: `Introducing ${selectedSlug}`,
            subheading: 'Configure structured sections cleanly from Website Studio.',
            ctaPrimary: { label: 'Get Started', to: '/register' },
          },
        ],
      });
      setSavedDraftId(null);
    }
    setSelectedSectionIdx(0);
  }, [configsQuery.data, selectedSlug]);

  const activeDomain = tab === 'navigation' ? 'WEBSITE_NAV' : 'WEBSITE_PAGE';
  const activePayload = tab === 'navigation' ? navDraft : pageDraft;
  const activeSlug = tab === 'navigation' ? 'default' : pageDraft.slug;

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType: 'GLOBAL',
        domain: activeDomain,
        slugOrKey: activeSlug,
        configJson: activePayload,
      }),
    onSuccess: (res) => {
      setSavedDraftId(res.version.id);
      void qc.invalidateQueries({ queryKey: ['admin-studio-website-configs'] });
      pushToast({ title: 'Website draft saved cleanly', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Save failed', variant: 'error' }),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      const draft = await api.post<{ version: { id: string } }>('/admin/studio/configs/draft', {
        scopeType: 'GLOBAL',
        domain: activeDomain,
        slugOrKey: activeSlug,
        configJson: activePayload,
      });
      setSavedDraftId(draft.version.id);
      return api.post<StudioValidationResult>(`/admin/studio/configs/${draft.version.id}/validate`, {});
    },
    onSuccess: (res) => {
      setValidationResult(res);
      pushToast({
        title: res.valid ? 'Website configuration valid' : 'Validation detected errors',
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
        scopeType: 'GLOBAL',
        domain: activeDomain,
        slugOrKey: activeSlug,
        configJson: activePayload,
        releaseNotes,
      });
      return api.post(`/admin/studio/configs/${draft.version.id}/publish`, { releaseNotes });
    },
    onSuccess: () => {
      setPublishOpen(false);
      setSavedDraftId(null);
      void qc.invalidateQueries({ queryKey: ['admin-studio-website-configs'] });
      void qc.invalidateQueries({ queryKey: ['public-website-config'] });
      pushToast({ title: 'Published to live public website', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Publish failed', variant: 'error' }),
  });

  const addMediaMutation = useMutation({
    mutationFn: () => api.post('/admin/studio/media', { ...mediaForm, mode: 'url' }),
    onSuccess: () => {
      setMediaForm({ filename: '', publicUrl: '', altText: '' });
      void qc.invalidateQueries({ queryKey: ['admin-studio-media'] });
      pushToast({ title: 'Media asset registered', variant: 'success' });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Failed', variant: 'error' }),
  });

  const knownSlugs = Array.from(
    new Set([
      'home',
      'features',
      'pricing',
      'privacy',
      ...(configsQuery.data?.versions
        .filter((v) => v.domain === 'WEBSITE_PAGE')
        .map((v) => v.slugOrKey) ?? []),
    ])
  );

  const selectedSection = pageDraft.sections[selectedSectionIdx];

  const moveSection = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= pageDraft.sections.length) return;
    const copy = [...pageDraft.sections];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item!);
    setPageDraft({ ...pageDraft, sections: copy });
    setSelectedSectionIdx(nextIdx);
  };

  const addSection = (type: WebsiteSectionType) => {
    const newSec: WebsiteSectionBlock = {
      id: `${type}-${Date.now().toString().slice(-4)}`,
      type,
      visible: true,
      heading: `New ${type.replace(/_/g, ' ')}`,
      subheading: 'Edit section copy in the inspector panel.',
      ...(type === 'feature_grid' || type === 'stat_strip' || type === 'faq_accordion'
        ? { items: [{ id: 'i1', title: 'Sample Item', description: 'Editable description' }] }
        : {}),
      ...(type === 'rich_content' ? { bodyParagraphs: ['Add structured copy paragraphs here.'] } : {}),
    };
    setPageDraft({ ...pageDraft, sections: [...pageDraft.sections, newSec] });
    setSelectedSectionIdx(pageDraft.sections.length);
  };

  if (tab === 'media') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-display font-bold text-[#111827]">Website Studio — Media Assets</h1>
            <p className="text-xs text-[#6B7280]">
              Register SSRF-verified public URLs or inspect S3 media storage configuration.
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setTab('pages')}>Pages Editor</Button>
            <Button size="sm" variant="secondary" onClick={() => setTab('navigation')}>Nav &amp; Footer</Button>
          </div>
        </div>

        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <span className="font-semibold">S3 Binary Storage: </span>
            <Badge variant={mediaQuery.data?.storageConfigured ? 'success' : 'warning'}>
              {mediaQuery.data?.storageConfigured ? 'Configured' : 'Unconfigured locally (HTTPS URL registration active)'}
            </Badge>
          </div>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-4 p-4 space-y-3">
            <h3 className="text-sm font-semibold">Register Asset URL</h3>
            <Input
              label="Filename"
              value={mediaForm.filename}
              onChange={(e) => setMediaForm({ ...mediaForm, filename: e.target.value })}
              placeholder="hero-banner.png"
            />
            <Input
              label="Asset URL (/path or https://...)"
              value={mediaForm.publicUrl}
              onChange={(e) => setMediaForm({ ...mediaForm, publicUrl: e.target.value })}
              placeholder="/hero-sales-ai.jpg"
            />
            <Input
              label="Alt Text"
              value={mediaForm.altText}
              onChange={(e) => setMediaForm({ ...mediaForm, altText: e.target.value })}
            />
            <Button size="sm" loading={addMediaMutation.isPending} onClick={() => addMediaMutation.mutate()}>
              <ImageIcon className="h-3.5 w-3.5" /> Register Asset
            </Button>
          </Card>

          <Card className="lg:col-span-8 p-4">
            <h3 className="text-sm font-semibold mb-3">Registered Assets</h3>
            <div className="divide-y divide-[#F0F0F0] text-xs">
              {(mediaQuery.data?.assets ?? []).length === 0 ? (
                <p className="text-[#6B7280] py-6 text-center">No Studio media assets registered yet.</p>
              ) : (
                (mediaQuery.data?.assets ?? []).map((a) => (
                  <div key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#111827]">{a.filename}</p>
                      <p className="font-mono text-[11px] text-[#6B7280] truncate">{a.publicUrl}</p>
                    </div>
                    <Badge variant="neutral">{a.altText || 'No alt'}</Badge>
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
        {[
          { id: 'pages' as const, label: 'Pages & Sections' },
          { id: 'navigation' as const, label: 'Navigation, Header & Footer' },
          { id: 'media' as const, label: 'Media Assets' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              tab === t.id
                ? 'bg-[#111827] text-white border-[#111827]'
                : 'bg-white text-[#4B5563] border-[#E5E7EB] hover:text-[#111827]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <StudioWorkspaceFrame
        title="Website Studio"
        subtitle="Manage public marketing pages, allowlisted blocks, header/footer navigation, and SEO without deploying code."
        scopeBadge={<Badge variant="brand">GLOBAL</Badge>}
        statusText={tab === 'pages' ? `Page: /${pageDraft.slug === 'home' ? '' : `p/${pageDraft.slug}`}` : 'Header & Footer'}
        saving={saveDraftMutation.isPending}
        validating={validateMutation.isPending}
        publishing={publishMutation.isPending}
        validationResult={validationResult}
        onValidate={() => validateMutation.mutate()}
        onSaveDraft={() => saveDraftMutation.mutate()}
        onPublish={() => setPublishOpen(true)}
        outlinePane={
          tab === 'navigation' ? (
            <div className="space-y-3 text-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Global Chrome Slots
              </p>
              <p className="text-[#4B5563]">
                Configure the top announcement bar, sign-in / trial CTA targets, footer tagline, and footer link columns.
              </p>
              <Button size="sm" variant="secondary" className="w-full" onClick={() => setNavDraft(DEFAULT_WEBSITE_NAV)}>
                Reset Nav to Defaults
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Active Page
                </label>
                <select
                  value={selectedSlug}
                  onChange={(e) => setSelectedSlug(e.target.value)}
                  className="w-full h-9 mt-1 px-2.5 rounded-lg border border-[#E5E7EB] text-xs bg-white"
                >
                  {knownSlugs.map((s) => (
                    <option key={s} value={s}>
                      {s === 'home' ? '/ (Homepage)' : `/p/${s}`}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5 mt-2">
                  <input
                    type="text"
                    value={newSlug}
                    onChange={(e) => setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    placeholder="new-slug"
                    className="flex-1 h-8 px-2.5 rounded-lg border border-[#E5E7EB] text-xs font-mono"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={newSlug.length < 2}
                    onClick={() => {
                      setSelectedSlug(newSlug);
                      setNewSlug('');
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="border-t border-[#F0F0F0] pt-3 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Page Sections ({pageDraft.sections.length})
                </p>
                {pageDraft.sections.map((sec, idx) => (
                  <div
                    key={sec.id}
                    onClick={() => setSelectedSectionIdx(idx)}
                    className={`p-2 rounded-lg border text-xs flex items-center justify-between gap-1 cursor-pointer ${
                      idx === selectedSectionIdx
                        ? 'border-[#111827] bg-[#FAFAFA] font-semibold'
                        : 'border-[#E5E7EB] hover:bg-[#FAFAFA]'
                    }`}
                  >
                    <span className="truncate">{sec.heading || sec.type}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button type="button" onClick={(e) => { e.stopPropagation(); moveSection(idx, -1); }} className="p-1 text-[#6B7280]">
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={(e) => { e.stopPropagation(); moveSection(idx, 1); }} className="p-1 text-[#6B7280]">
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const copy = [...pageDraft.sections];
                          copy[idx] = { ...sec, visible: !sec.visible };
                          setPageDraft({ ...pageDraft, sections: copy });
                        }}
                        className="p-1 text-[#6B7280]"
                      >
                        {sec.visible ? <Eye className="h-3 w-3 text-[#059669]" /> : <EyeOff className="h-3 w-3" />}
                      </button>
                    </div>
                  </div>
                ))}

                <div className="pt-2">
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        addSection(e.target.value as WebsiteSectionType);
                        e.target.value = '';
                      }
                    }}
                    className="w-full h-8 px-2 rounded-lg border border-dashed border-[#D4D4D4] text-xs bg-white"
                  >
                    <option value="">+ Add Allowlisted Section Block...</option>
                    <option value="hero_centered">Hero Centered</option>
                    <option value="stat_strip">Stat Strip</option>
                    <option value="feature_grid">Feature Grid</option>
                    <option value="pricing_matrix">Live Pricing Matrix</option>
                    <option value="faq_accordion">FAQ Accordion</option>
                    <option value="rich_content">Rich Content Paragraphs</option>
                    <option value="cta_banner">CTA Banner</option>
                  </select>
                </div>
              </div>
            </div>
          )
        }
        previewPane={
          <ViewportPreviewFrame
            title={tab === 'navigation' ? 'Header & Footer Preview' : `Page Preview: ${pageDraft.slug}`}
            viewport={viewport}
            onViewportChange={setViewport}
          >
            {tab === 'navigation' ? (
              <div className="text-xs">
                {navDraft.announcementBar.enabled && (
                  <div className="bg-[#111827] text-white px-3 py-1.5 text-center flex items-center justify-center gap-2">
                    {navDraft.announcementBar.badge && (
                      <span className="bg-[#10B981] text-[#111827] rounded-full px-1.5 py-0.5 text-[10px] font-bold">
                        {navDraft.announcementBar.badge}
                      </span>
                    )}
                    <span>{navDraft.announcementBar.text}</span>
                  </div>
                )}
                <div className="p-4 border-b border-[#E5E7EB] flex items-center justify-between">
                  <span className="font-bold">Neqtra AI</span>
                  <div className="flex gap-2">
                    <span className="px-2.5 py-1 border rounded-full">{navDraft.ctaSecondary.label}</span>
                    <span className="px-2.5 py-1 bg-[#111827] text-white rounded-full">{navDraft.ctaPrimary.label}</span>
                  </div>
                </div>
                <div className="p-6 bg-[#F8F9FB] space-y-4">
                  <p className="text-[#4B5563]">{navDraft.footerTagline}</p>
                  <div className="grid grid-cols-3 gap-4">
                    {navDraft.footerColumns.map((c) => (
                      <div key={c.id}>
                        <p className="font-semibold text-[#111827] mb-1">{c.heading}</p>
                        {c.links.map((l) => (
                          <p key={l.label} className="text-[11px] text-[#6B7280]">{l.label}</p>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#F0F0F0]">
                <div className="px-4 py-2.5 bg-white flex items-center justify-between text-[11px] text-[#4B5563]">
                  <span className="font-bold text-[#111827]">Neqtra AI</span>
                  <div className="flex items-center gap-3">
                    {navDraft.primaryLinks.filter((l) => l.visible).slice(0, 4).map((l) => (
                      <span key={l.id}>{l.label}</span>
                    ))}
                  </div>
                </div>
                <PublicSectionRenderer page={pageDraft} />
                <div className="px-4 py-3 bg-[#F8F9FB] text-[10px] text-[#6B7280] flex items-center justify-between">
                  <span>{navDraft.footerTagline}</span>
                  <span>{navDraft.copyrightText}</span>
                </div>
              </div>
            )}
          </ViewportPreviewFrame>
        }
        inspectorPane={
          tab === 'navigation' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                <Globe className="h-4 w-4 text-[#059669]" /> Global Navigation Properties
              </div>
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={navDraft.announcementBar.enabled}
                  onChange={(e) =>
                    setNavDraft({
                      ...navDraft,
                      announcementBar: { ...navDraft.announcementBar, enabled: e.target.checked },
                    })
                  }
                />
                Enable Top Announcement Bar
              </label>
              <Input
                label="Announcement Text"
                value={navDraft.announcementBar.text}
                onChange={(e) =>
                  setNavDraft({
                    ...navDraft,
                    announcementBar: { ...navDraft.announcementBar, text: e.target.value },
                  })
                }
              />
              <Input
                label="Primary CTA Label"
                value={navDraft.ctaPrimary.label}
                onChange={(e) =>
                  setNavDraft({ ...navDraft, ctaPrimary: { ...navDraft.ctaPrimary, label: e.target.value } })
                }
              />
              <Input
                label="Footer Tagline"
                value={navDraft.footerTagline}
                onChange={(e) => setNavDraft({ ...navDraft, footerTagline: e.target.value })}
              />
              <Input
                label="Copyright Text"
                value={navDraft.copyrightText}
                onChange={(e) => setNavDraft({ ...navDraft, copyrightText: e.target.value })}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2 pb-3 border-b border-[#F0F0F0]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">SEO Metadata</p>
                <Input
                  label="Meta Title"
                  value={pageDraft.seo.metaTitle}
                  onChange={(e) =>
                    setPageDraft({ ...pageDraft, seo: { ...pageDraft.seo, metaTitle: e.target.value } })
                  }
                />
                <Input
                  label="Meta Description"
                  value={pageDraft.seo.metaDescription}
                  onChange={(e) =>
                    setPageDraft({ ...pageDraft, seo: { ...pageDraft.seo, metaDescription: e.target.value } })
                  }
                />
              </div>

              {selectedSection && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#111827]">
                      Block: <span className="font-mono">{selectedSection.type}</span>
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const copy = pageDraft.sections.filter((_, i) => i !== selectedSectionIdx);
                        setPageDraft({ ...pageDraft, sections: copy });
                        setSelectedSectionIdx(0);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  </div>
                  <Input
                    label="Eyebrow"
                    value={selectedSection.eyebrow ?? ''}
                    onChange={(e) => {
                      const copy = [...pageDraft.sections];
                      copy[selectedSectionIdx] = { ...selectedSection, eyebrow: e.target.value || undefined };
                      setPageDraft({ ...pageDraft, sections: copy });
                    }}
                  />
                  <Input
                    label="Heading"
                    value={selectedSection.heading ?? ''}
                    onChange={(e) => {
                      const copy = [...pageDraft.sections];
                      copy[selectedSectionIdx] = { ...selectedSection, heading: e.target.value || undefined };
                      setPageDraft({ ...pageDraft, sections: copy });
                    }}
                  />
                  <div>
                    <label className="text-xs font-medium text-[#111827]">Subheading</label>
                    <textarea
                      rows={3}
                      value={selectedSection.subheading ?? ''}
                      onChange={(e) => {
                        const copy = [...pageDraft.sections];
                        copy[selectedSectionIdx] = { ...selectedSection, subheading: e.target.value || undefined };
                        setPageDraft({ ...pageDraft, sections: copy });
                      }}
                      className="w-full mt-1 p-2 rounded-lg border border-[#E5E7EB] text-xs"
                    />
                  </div>
                  {selectedSection.ctaPrimary && (
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        label="CTA Label"
                        value={selectedSection.ctaPrimary.label}
                        onChange={(e) => {
                          const copy = [...pageDraft.sections];
                          copy[selectedSectionIdx] = {
                            ...selectedSection,
                            ctaPrimary: { ...selectedSection.ctaPrimary!, label: e.target.value },
                          };
                          setPageDraft({ ...pageDraft, sections: copy });
                        }}
                      />
                      <Input
                        label="CTA Path"
                        value={selectedSection.ctaPrimary.to}
                        onChange={(e) => {
                          const copy = [...pageDraft.sections];
                          copy[selectedSectionIdx] = {
                            ...selectedSection,
                            ctaPrimary: { ...selectedSection.ctaPrimary!, to: e.target.value },
                          };
                          setPageDraft({ ...pageDraft, sections: copy });
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        }
      />

      <PublishReleaseModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        loading={publishMutation.isPending}
        domainLabel={tab === 'navigation' ? 'Website Navigation & Footer' : `Page /${pageDraft.slug}`}
        onConfirm={(notes) => publishMutation.mutate(notes)}
      />
    </div>
  );
}
