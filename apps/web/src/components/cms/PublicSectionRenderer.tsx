import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ChevronDown, Sparkles } from 'lucide-react';
import type { BrandTokensConfig, WebsitePageConfig, WebsiteSectionBlock } from '@neqtra/types';
import { DEFAULT_BRAND_TOKENS, isSafeNavTarget } from '@neqtra/types';
import { api } from '../../lib/api';
import { Card } from '../ui/Primitives';
import { ProviderIcon } from '../ui/ProviderIcon';

interface PublicPlanItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  monthlyAiCredits: number;
  maxWorkspaces: number;
  maxAgents: number;
  features: Record<string, unknown>;
}

function SafeLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: React.ReactNode;
}) {
  const safe = isSafeNavTarget(to) ? to : '/';
  if (safe.startsWith('http')) {
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link to={safe} className={className}>
      {children}
    </Link>
  );
}

function PricingSectionView({ section }: { section: WebsiteSectionBlock }) {
  const [annual, setAnnual] = useState(true);
  const plansQuery = useQuery({
    queryKey: ['public-plans-catalog'],
    queryFn: () => api.get<PublicPlanItem[]>('/public/plans'),
    staleTime: 60_000,
  });
  const plans = plansQuery.data ?? [];

  return (
    <section className="max-w-6xl mx-auto px-6 py-16 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          {section.eyebrow && <span className="eyebrow-pill mb-5">{section.eyebrow}</span>}
          {section.heading && (
            <h2 className="site-title">
              {section.heading}
            </h2>
          )}
          {section.subheading && <p className="text-sm text-ink3 mt-2">{section.subheading}</p>}
        </div>
        <div className="inline-flex rounded-full border border-line p-1 bg-well text-sm font-semibold">
          <button
            type="button"
            onClick={() => setAnnual(false)}
            className={`px-3 py-1.5 rounded-full ${!annual ? 'bg-strong text-white' : 'text-ink3'}`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setAnnual(true)}
            className={`px-3 py-1.5 rounded-full ${annual ? 'bg-strong text-white' : 'text-ink3'}`}
          >
            Annual (20% off)
          </button>
        </div>
      </div>

      {plans.length === 0 ? (
        <p className="text-sm text-ink3">Loading plan tiers...</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {plans.map((p) => {
            const cents = annual ? Math.round(p.yearlyPriceCents / 12) : p.monthlyPriceCents;
            return (
              <Card key={p.id} className="p-6 rounded-2xl flex flex-col justify-between gap-4 border-line">
                <div>
                  <h3 className="font-display text-lg font-medium text-ink">{p.name}</h3>
                  {p.description && <p className="text-sm text-ink3 mt-1">{p.description}</p>}
                  <p className="kpi-serif text-3xl font-semibold text-ink mt-4">
                    ${(cents / 100).toFixed(0)}
                    <span className="text-sm font-sans font-normal text-ink3">/mo</span>
                  </p>
                  <ul className="mt-4 space-y-1.5 text-sm text-ink2">
                    <li>{p.monthlyAiCredits.toLocaleString()} AI credits / mo</li>
                    <li>Up to {p.maxWorkspaces} workspaces · {p.maxAgents} inbox agents</li>
                  </ul>
                </div>
                <SafeLink
                  to="/register"
                  className="inline-flex items-center justify-center h-9 rounded-full bg-strong text-white text-sm font-semibold hover:bg-strong2"
                >
                  Get started with {p.name}
                </SafeLink>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function PublicSectionRenderer({
  page,
  brandTokens = DEFAULT_BRAND_TOKENS,
}: {
  page: WebsitePageConfig;
  brandTokens?: BrandTokensConfig;
}) {
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [openFaq, setOpenFaq] = useState<string | null>(null);
  // Until a brand is set up in the admin area, the website's own colours are used
  const brand = (name: 'accent' | 'primary', own: string) =>
    brandTokens.colors[name] === DEFAULT_BRAND_TOKENS.colors[name] ? own : brandTokens.colors[name] || own;
  const accent = brand('accent', '#39C95A');
  const primary = brand('primary', '#4C5BFF');

  return (
    <div className="divide-y divide-line">
      {page.sections
        .filter((s) => s.visible)
        .map((sec) => {
          if (sec.type === 'hero_centered') {
            return (
              <section key={sec.id} className="max-w-5xl mx-auto px-6 py-24 lg:py-32 text-center space-y-6">
                {sec.eyebrow && (
                  <span className="eyebrow-pill inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
                    {sec.eyebrow}
                  </span>
                )}
                {sec.heading && (
                  <h1 className="site-title">
                    {sec.heading}
                  </h1>
                )}
                {sec.subheading && (
                  <p className="text-base md:text-lg text-ink3 max-w-2xl mx-auto leading-relaxed">
                    {sec.subheading}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  {sec.ctaPrimary && (
                    <SafeLink
                      to={sec.ctaPrimary.to}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full text-white text-sm font-bold transition-colors"
                    >
                      <span
                        className="inline-flex items-center gap-2 h-11 px-6 rounded-full text-white"
                        style={{ backgroundColor: primary }}
                      >
                        {sec.ctaPrimary.label}
                        <ArrowRight className="h-4 w-4" />
                      </span>
                    </SafeLink>
                  )}
                  {sec.ctaSecondary && (
                    <SafeLink
                      to={sec.ctaSecondary.to}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-line bg-surface hover:bg-well text-ink text-sm font-semibold"
                    >
                      {sec.ctaSecondary.label}
                    </SafeLink>
                  )}
                </div>
                {sec.imageUrl && isSafeNavTarget(sec.imageUrl) && (
                  <div className="pt-6">
                    <img
                      src={sec.imageUrl}
                      alt={sec.imageAlt || sec.heading || 'Hero showcase'}
                      className="mx-auto rounded-2xl border border-line max-h-[440px] object-cover shadow-sm"
                    />
                  </div>
                )}
              </section>
            );
          }

          if (sec.type === 'stat_strip') {
            return (
              <section key={sec.id} className="bg-well">
                <div className="max-w-6xl mx-auto px-6 py-10 grid grid-cols-2 md:grid-cols-4 gap-4">
                  {(sec.items ?? []).map((it) => (
                    <Card key={it.id} className="p-5 bg-surface">
                      <p className="kpi-serif text-3xl font-medium text-ink">{it.stat ?? it.title}</p>
                      <p className="text-sm font-semibold text-ink mt-1">{it.title}</p>
                      {it.description && <p className="text-xs text-ink3 mt-0.5">{it.description}</p>}
                    </Card>
                  ))}
                </div>
              </section>
            );
          }

          if (sec.type === 'feature_grid') {
            return (
              <section key={sec.id} className="max-w-6xl mx-auto px-6 py-16 space-y-8">
                <div className="max-w-2xl">
                  {sec.eyebrow && <span className="eyebrow-pill mb-5">{sec.eyebrow}</span>}
                  {sec.heading && (
                    <h2 className="site-title">
                      {sec.heading}
                    </h2>
                  )}
                  {sec.subheading && <p className="text-sm text-ink3 mt-2">{sec.subheading}</p>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {(sec.items ?? []).map((it) => (
                    <Card key={it.id} className="p-6 rounded-2xl space-y-2 border-line">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: accent }} />
                        <h3 className="font-display text-lg font-medium text-ink">{it.title}</h3>
                      </div>
                      {it.description && <p className="text-sm text-ink3 leading-relaxed">{it.description}</p>}
                    </Card>
                  ))}
                </div>
              </section>
            );
          }

          if (sec.type === 'interactive_step_tabs') {
            const items = sec.items ?? [];
            const active = items[activeTabIdx] ?? items[0];
            return (
              <section key={sec.id} className="bg-well">
                <div className="max-w-6xl mx-auto px-6 py-16 space-y-8">
                  <div className="max-w-2xl">
                    {sec.eyebrow && <span className="eyebrow-pill mb-5">{sec.eyebrow}</span>}
                    {sec.heading && (
                      <h2 className="site-title">
                        {sec.heading}
                      </h2>
                    )}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 space-y-2">
                      {items.map((st, idx) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setActiveTabIdx(idx)}
                          className={`w-full text-left p-4 rounded-xl border transition-colors ${
                            idx === activeTabIdx
                              ? 'bg-surface border-strong shadow-sm'
                              : 'bg-surface/60 border-line hover:border-line2'
                          }`}
                        >
                          {st.badge && (
                            <p className="text-xs font-bold" style={{ color: accent }}>
                              {st.badge}
                            </p>
                          )}
                          <p className="text-sm font-semibold text-ink mt-0.5">{st.title}</p>
                        </button>
                      ))}
                    </div>
                    {active && (
                      <Card className="lg:col-span-7 p-6 bg-surface rounded-2xl space-y-4">
                        <h3 className="text-lg font-bold text-ink">{active.title}</h3>
                        {active.description && <p className="text-sm text-ink3">{active.description}</p>}
                        {active.bullets && active.bullets.length > 0 && (
                          <ul className="space-y-2 text-sm text-ink2">
                            {active.bullets.map((b, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: accent }} />
                                <span>{b}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </Card>
                    )}
                  </div>
                </div>
              </section>
            );
          }

          if (sec.type === 'integration_tile_grid') {
            return (
              <section key={sec.id} className="bg-well">
                <div className="max-w-6xl mx-auto px-6 py-16 space-y-6">
                  {sec.heading && (
                    <h2 className="site-title">
                      {sec.heading}
                    </h2>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
                    {(sec.items ?? []).map((tile) => (
                      <div
                        key={tile.id}
                        className="rounded-xl border border-line bg-surface px-3 py-3 flex items-center gap-2.5"
                      >
                        <ProviderIcon provider={tile.icon ?? tile.id} size={18} />
                        <span className="text-sm font-medium text-ink truncate">{tile.title}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            );
          }

          if (sec.type === 'pricing_matrix') {
            return <PricingSectionView key={sec.id} section={sec} />;
          }

          if (sec.type === 'faq_accordion') {
            return (
              <section key={sec.id} className="max-w-3xl mx-auto px-6 py-16 space-y-6">
                {sec.heading && (
                  <h2 className="site-title text-center">
                    {sec.heading}
                  </h2>
                )}
                <div className="divide-y divide-line border-y border-line">
                  {(sec.items ?? []).map((q) => {
                    const isOpen = openFaq === q.id;
                    return (
                      <div key={q.id} className="py-4">
                        <button
                          type="button"
                          onClick={() => setOpenFaq(isOpen ? null : q.id)}
                          className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-ink"
                        >
                          <span>{q.title}</span>
                          <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                        {isOpen && q.description && (
                          <p className="text-sm text-ink3 mt-2 leading-relaxed">{q.description}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          }

          if (sec.type === 'rich_content') {
            return (
              <section key={sec.id} className="max-w-4xl mx-auto px-6 py-14 space-y-4">
                {sec.eyebrow && <span className="eyebrow-pill">{sec.eyebrow}</span>}
                {sec.heading && (
                  <h2 className="site-title">
                    {sec.heading}
                  </h2>
                )}
                {sec.subheading && <p className="text-sm text-ink3">{sec.subheading}</p>}
                <div className="space-y-3 text-sm text-ink2 leading-relaxed">
                  {(sec.bodyParagraphs ?? []).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </section>
            );
          }

          // cta_banner
          return (
            <section key={sec.id} className="relative isolate overflow-hidden">
              <div aria-hidden="true" className="site-floor absolute inset-0 -z-10" />
              <div className="max-w-4xl mx-auto px-6 py-16 text-center space-y-5">
                {sec.heading && (
                  <h2 className="site-title">
                    {sec.heading}
                  </h2>
                )}
                {sec.subheading && <p className="text-sm text-ink2 max-w-xl mx-auto">{sec.subheading}</p>}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  {sec.ctaPrimary && (
                    <SafeLink
                      to={sec.ctaPrimary.to}
                      className="btn-go"
                    >
                      {sec.ctaPrimary.label} <ArrowRight className="h-4 w-4" />
                    </SafeLink>
                  )}
                  {sec.ctaSecondary && (
                    <SafeLink
                      to={sec.ctaSecondary.to}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-line2 hover:bg-well2 text-ink text-sm font-semibold"
                    >
                      {sec.ctaSecondary.label}
                    </SafeLink>
                  )}
                </div>
              </div>
            </section>
          );
        })}
    </div>
  );
}
