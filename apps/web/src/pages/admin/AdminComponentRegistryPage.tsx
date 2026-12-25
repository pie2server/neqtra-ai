import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Boxes, Copy, LayoutGrid, ShieldCheck } from 'lucide-react';
import {
  DEFAULT_APP_EXPERIENCE,
  REGISTERED_APP_ROUTES,
  type WebsitePageConfig,
  type WebsiteSectionBlock,
  type WebsiteSectionType,
} from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { PublicSectionRenderer } from '../../components/cms/PublicSectionRenderer';
import { ViewportPreviewFrame, type PreviewViewport } from '../../components/admin/studio/StudioPrimitives';

interface WebsiteBlockSpec {
  type: WebsiteSectionType;
  label: string;
  desc: string;
  properties: Array<{ name: string; type: string; rule: string }>;
  sample: WebsiteSectionBlock;
}

const ALLOWLISTED_WEBSITE_BLOCKS: WebsiteBlockSpec[] = [
  {
    type: 'hero_centered',
    label: 'Hero Centered',
    desc: 'Eyebrow pill, H1 heading, dual CTAs, and optional hero image',
    properties: [
      { name: 'eyebrow', type: 'string', rule: 'Optional badge text, max 80 chars' },
      { name: 'heading', type: 'string', rule: 'Required H1 copy, max 240 chars' },
      { name: 'subheading', type: 'string', rule: 'Supporting copy, max 500 chars' },
      { name: 'ctaPrimary', type: '{ label, to }', rule: 'Validated internal / or https:// target' },
      { name: 'imageUrl', type: 'url', rule: 'SSRF-checked HTTPS image URL' },
    ],
    sample: {
      id: 'preview-hero',
      type: 'hero_centered',
      visible: true,
      eyebrow: 'ENTERPRISE AI INBOX',
      heading: 'Turn cold replies into booked meetings automatically.',
      subheading: 'Schema-validated hero block rendered without arbitrary HTML or scripts.',
      ctaPrimary: { label: 'Start Free Trial', to: '/register' },
      ctaSecondary: { label: 'Book Demo', to: '/demo' },
    },
  },
  {
    type: 'stat_strip',
    label: 'Metric Stat Strip',
    desc: '4-column KPI/SLA credibility strip using serif numeric typography',
    properties: [
      { name: 'items[].stat', type: 'string', rule: 'Metric display string (e.g. 99.9%)' },
      { name: 'items[].title', type: 'string', rule: 'Metric label, max 80 chars' },
      { name: 'items[].description', type: 'string', rule: 'Optional sub-caption' },
    ],
    sample: {
      id: 'preview-stats',
      type: 'stat_strip',
      visible: true,
      heading: 'Proven Enterprise Outcomes',
      items: [
        { id: 's1', stat: '3.4x', title: 'Faster Lead Response', description: 'Under 90s median draft' },
        { id: 's2', stat: '100%', title: 'Tenant Isolation', description: 'Row-locked org boundaries' },
        { id: 's3', stat: '27+', title: 'Native Connectors', description: 'Email, CRM & Calendar' },
        { id: 's4', stat: '0', title: 'Synthetic Sends', description: 'Strict provider ACK receipts' },
      ],
    },
  },
  {
    type: 'feature_grid',
    label: 'Feature Grid',
    desc: '2-column capability cards with checkmark icons and descriptions',
    properties: [
      { name: 'heading', type: 'string', rule: 'Section H2 title' },
      { name: 'items[].title', type: 'string', rule: 'Feature card heading' },
      { name: 'items[].description', type: 'string', rule: 'Structured explanation' },
    ],
    sample: {
      id: 'preview-features',
      type: 'feature_grid',
      visible: true,
      heading: 'Built for Revenue Operations',
      items: [
        { id: 'f1', title: 'Approval Gates', description: 'Route sensitive replies to Slack or team inbox review.' },
        { id: 'f2', title: 'RAG Grounding', description: 'Cite verified workspace knowledge documents automatically.' },
      ],
    },
  },
  {
    type: 'interactive_step_tabs',
    label: 'Interactive Step Switcher',
    desc: 'Tab-driven walkthrough panel with bulleted highlights',
    properties: [
      { name: 'items[].badge', type: 'string', rule: 'Tab step pill (e.g. 1. Connect)' },
      { name: 'items[].title', type: 'string', rule: 'Step headline' },
      { name: 'items[].bullets', type: 'string[]', rule: 'Checkmarked bullet array' },
    ],
    sample: {
      id: 'preview-steps',
      type: 'interactive_step_tabs',
      visible: true,
      heading: 'How Neqtra Orchestrates Replies',
      items: [
        { id: 'st1', badge: '1. Ingest', title: 'Unify Email & LinkedIn Threads', bullets: ['Webhook signature verification', 'Workspace routing'] },
        { id: 'st2', badge: '2. Ground', title: 'Classify & Draft with RAG', bullets: ['Workspace KB retrieval', 'Structured intent scoring'] },
      ],
    },
  },
  {
    type: 'integration_tile_grid',
    label: 'Integration Tile Grid',
    desc: 'Connected tool grid using verified ProviderIcon assets',
    properties: [
      { name: 'heading', type: 'string', rule: 'Section title' },
      { name: 'items[].icon', type: 'string', rule: 'Provider icon key (gmail, outlook, hubspot, slack)' },
      { name: 'items[].badge', type: 'string', rule: 'Category pill' },
    ],
    sample: {
      id: 'preview-int',
      type: 'integration_tile_grid',
      visible: true,
      heading: 'Verified Channel & CRM Connectors',
      items: [
        { id: 'i1', icon: 'gmail', title: 'Gmail', badge: 'Email' },
        { id: 'i2', icon: 'outlook', title: 'Outlook', badge: 'Email' },
        { id: 'i3', icon: 'hubspot', title: 'HubSpot', badge: 'CRM' },
        { id: 'i4', icon: 'slack', title: 'Slack', badge: 'Approvals' },
      ],
    },
  },
  {
    type: 'pricing_matrix',
    label: 'Live Pricing Matrix',
    desc: 'Monthly/annual toggle hydrated live from active Plan records',
    properties: [
      { name: 'heading', type: 'string', rule: 'Pricing matrix header' },
      { name: 'subheading', type: 'string', rule: 'Hydrated dynamically from /api/v1/public/plans' },
    ],
    sample: {
      id: 'preview-pricing',
      type: 'pricing_matrix',
      visible: true,
      heading: 'Transparent SaaS Plans',
      subheading: 'All plans hydrate live pricing, seat caps, and AI credits from PostgreSQL.',
    },
  },
  {
    type: 'faq_accordion',
    label: 'FAQ Accordion',
    desc: 'Expandable question and answer list',
    properties: [
      { name: 'items[].title', type: 'string', rule: 'Question prompt' },
      { name: 'items[].description', type: 'string', rule: 'Plain-text answer (XSS safe)' },
    ],
    sample: {
      id: 'preview-faq',
      type: 'faq_accordion',
      visible: true,
      heading: 'Frequently Asked Questions',
      items: [
        { id: 'q1', title: 'Is multi-tenant isolation enforced server-side?', description: 'Yes, every API endpoint and BullMQ job validates organization and workspace ownership.' },
      ],
    },
  },
  {
    type: 'rich_content',
    label: 'Rich Content Copy',
    desc: 'Safe multi-paragraph editorial or legal policy block (no raw HTML)',
    properties: [
      { name: 'heading', type: 'string', rule: 'Editorial heading' },
      { name: 'bodyParagraphs', type: 'string[]', rule: 'Plain text paragraphs safely escaped by React' },
    ],
    sample: {
      id: 'preview-copy',
      type: 'rich_content',
      visible: true,
      heading: 'Architecture Guarantee',
      bodyParagraphs: [
        'Configuration data uses typed JSON schemas validated by Zod rather than raw HTML or JavaScript snippets.',
      ],
    },
  },
  {
    type: 'cta_banner',
    label: 'Dark Conversion Banner',
    desc: 'Full-width CTA band with primary and secondary links',
    properties: [
      { name: 'heading', type: 'string', rule: 'Conversion prompt headline' },
      { name: 'ctaPrimary', type: '{ label, to }', rule: 'Safe internal/HTTPS link' },
    ],
    sample: {
      id: 'preview-cta',
      type: 'cta_banner',
      visible: true,
      heading: 'Deploy your autonomous revenue team safely.',
      subheading: 'Full governance, versioning, and instant rollback across environments.',
      ctaPrimary: { label: 'Start Workspace', to: '/register' },
    },
  },
];

const REUSABLE_PAGE_TEMPLATES: Array<{ name: string; slug: string; page: WebsitePageConfig }> = [
  {
    name: 'Product Feature Landing',
    slug: 'enterprise-routing',
    page: {
      slug: 'enterprise-routing',
      title: 'Enterprise Reply Routing',
      seo: {
        metaTitle: 'Enterprise Reply Routing | Neqtra AI',
        metaDescription: 'Route every prospect reply with strict workspace isolation and human approvals.',
      },
      sections: [
        ALLOWLISTED_WEBSITE_BLOCKS[0]!.sample,
        ALLOWLISTED_WEBSITE_BLOCKS[2]!.sample,
      ],
    },
  },
  {
    name: 'Security & Trust Overview',
    slug: 'security-trust',
    page: {
      slug: 'security-trust',
      title: 'Security & Architecture',
      seo: {
        metaTitle: 'Security & Architecture | Neqtra AI',
        metaDescription: 'AES-256-GCM encryption, SSRF outbound protection, and immutable audit trails.',
      },
      sections: [
        {
          id: 'hero',
          type: 'hero_centered',
          visible: true,
          eyebrow: 'SECURITY & GOVERNANCE',
          heading: 'Enterprise multi-tenant security by default.',
          subheading: 'Every credential encrypted, every outbound request pinned, every admin action audited.',
        },
        ALLOWLISTED_WEBSITE_BLOCKS[7]!.sample,
      ],
    },
  },
];

export function AdminComponentRegistryPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const [cloning, setCloning] = useState<string | null>(null);
  const [selectedType, setSelectedType] = useState<WebsiteSectionType>('hero_centered');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');

  const selectedSpec =
    ALLOWLISTED_WEBSITE_BLOCKS.find((b) => b.type === selectedType) ?? ALLOWLISTED_WEBSITE_BLOCKS[0]!;

  const cloneTemplate = useMutation({
    mutationFn: (tpl: (typeof REUSABLE_PAGE_TEMPLATES)[number]) =>
      api.post('/admin/studio/configs/draft', {
        scopeType: 'GLOBAL',
        domain: 'WEBSITE_PAGE',
        slugOrKey: tpl.slug,
        configJson: tpl.page,
        releaseNotes: `Cloned from template ${tpl.name}`,
      }),
    onSuccess: (_res, tpl) => {
      pushToast({ title: `Draft "${tpl.name}" created in Website Studio`, variant: 'success' });
      navigate('/admin/studio/website');
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Clone failed', variant: 'error' }),
    onSettled: () => setCloning(null),
  });

  const previewPage: WebsitePageConfig = {
    slug: 'component-preview',
    title: selectedSpec.label,
    seo: { metaTitle: selectedSpec.label, metaDescription: selectedSpec.desc },
    sections: [selectedSpec.sample],
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">
            Component Registry &amp; Reusable Templates
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Explore allowlisted Zod-validated building blocks, supported property schemas, default payloads, and starter page templates.
          </p>
        </div>
        <Badge variant="success">
          <ShieldCheck className="h-3 w-3" /> Strict Allowlist · No Arbitrary HTML/JS
        </Badge>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[290px_minmax(0,1fr)_320px] gap-4 items-start">
        {/* Hierarchy / Allowlist Selector */}
        <Card className="p-4 space-y-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
              <Boxes className="h-3.5 w-3.5 text-[#059669]" /> Website Sections ({ALLOWLISTED_WEBSITE_BLOCKS.length})
            </div>
            <div className="space-y-1">
              {ALLOWLISTED_WEBSITE_BLOCKS.map((b) => (
                <button
                  key={b.type}
                  type="button"
                  onClick={() => setSelectedType(b.type)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs border transition-colors ${
                    selectedType === b.type
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white border-[#E5E7EB] text-[#111827] hover:bg-[#FAFAFA]'
                  }`}
                >
                  <p className="font-semibold">{b.label}</p>
                  <p className={`text-[10px] font-mono ${selectedType === b.type ? 'text-neutral-300' : 'text-[#6B7280]'}`}>
                    {b.type}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[#E5E7EB] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              <LayoutGrid className="h-3.5 w-3.5 text-[#059669]" /> Dashboard Widgets ({DEFAULT_APP_EXPERIENCE.dashboard.widgets.length})
            </div>
            <div className="space-y-1 text-[11px]">
              {DEFAULT_APP_EXPERIENCE.dashboard.widgets.map((w) => (
                <div key={w.key} className="flex items-center justify-between py-1 border-b border-[#F1F3F6] last:border-0">
                  <span className="font-medium text-[#111827]">{w.title}</span>
                  <span className="font-mono text-[10px] text-[#6B7280]">{w.key}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Live Isolated Preview */}
        <ViewportPreviewFrame
          title={`Block Preview: ${selectedSpec.label}`}
          viewport={viewport}
          onViewportChange={setViewport}
        >
          <PublicSectionRenderer page={previewPage} />
        </ViewportPreviewFrame>

        {/* Supported Properties & Validation Schema + Templates */}
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div>
              <Badge variant="brand">{selectedSpec.type}</Badge>
              <h2 className="text-sm font-semibold text-[#111827] mt-1.5">{selectedSpec.label}</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">{selectedSpec.desc}</p>
            </div>

            <div className="space-y-1.5 border-t border-[#F0F0F0] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Validated Schema Properties
              </p>
              {selectedSpec.properties.map((prop) => (
                <div key={prop.name} className="p-2 rounded-lg bg-[#FAFAFA] border border-[#E5E7EB] text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#111827]">{prop.name}</span>
                    <span className="font-mono text-[10px] text-[#059669]">{prop.type}</span>
                  </div>
                  <p className="text-[#6B7280] mt-0.5">{prop.rule}</p>
                </div>
              ))}
            </div>

            <div className="border-t border-[#F0F0F0] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1">
                Default JSON Payload
              </p>
              <pre className="p-2.5 rounded-lg bg-[#111827] text-neutral-100 text-[10px] font-mono overflow-x-auto max-h-44">
                {JSON.stringify(selectedSpec.sample, null, 2)}
              </pre>
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Reusable Page Templates
            </h3>
            <div className="space-y-2">
              {REUSABLE_PAGE_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.slug}
                  className="p-2.5 rounded-lg border border-[#E5E7EB] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827] truncate">{tpl.name}</p>
                    <p className="font-mono text-[10px] text-[#6B7280]">/p/{tpl.slug}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={cloning === tpl.slug}
                    onClick={() => {
                      setCloning(tpl.slug);
                      cloneTemplate.mutate(tpl);
                    }}
                  >
                    <Copy className="h-3 w-3" /> Use
                  </Button>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-[#6B7280]">
              Registered customer app routes guarded cleanly: {REGISTERED_APP_ROUTES.length} routes.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
