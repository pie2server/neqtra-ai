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
          {section.eyebrow && <span className="eyebrow-pill mb-3">{section.eyebrow}</span>}
          {section.heading && (
            <h2 className="font-marketing text-3xl md:text-4xl font-bold tracking-tighter text-[#111827]">
              {section.heading}
            </h2>
          )}
          {section.subheading && <p className="text-sm text-[#6B7280] mt-2">{section.subheading}</p>}
        </div>
        <div className="inline-flex rounded-full border border-[#E5E7EB] p-1 bg-[#F8F9FB] text-xs font-semibold">
          <button
            type="button"
            onClick={() => setAnnual(false)}
            className={`px-3 py-1.5 rounded-full ${!annual ? 'bg-[#111827] text-white' : 'text-[#6B7280]'}`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setAnnual(true)}
            className={`px-3 py-1.5 rounded-full ${annual ? 'bg-[#111827] text-white' : 'text-[#6B7280]'}`}
          >
            Annual (20% off)
          </button>
        </div>
      </div>

      {plans.length === 0 ? (
        <p className="text-xs text-[#6B7280]">Loading plan tiers...</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {plans.map((p) => {
            const cents = annual ? Math.round(p.yearlyPriceCents / 12) : p.monthlyPriceCents;
            return (
              <Card key={p.id} className="p-6 rounded-2xl flex flex-col justify-between gap-4 border-[#E5E7EB]">
                <div>
                  <h3 className="text-base font-bold text-[#111827]">{p.name}</h3>
                  {p.description && <p className="text-xs text-[#6B7280] mt-1">{p.description}</p>}
                  <p className="kpi-serif text-3xl font-semibold text-[#111827] mt-4">
                    ${(cents / 100).toFixed(0)}
                    <span className="text-xs font-sans font-normal text-[#6B7280]">/mo</span>
                  </p>
                  <ul className="mt-4 space-y-1.5 text-xs text-[#374151]">
                    <li>{p.monthlyAiCredits.toLocaleString()} AI credits / mo</li>
                    <li>Up to {p.maxWorkspaces} workspaces · {p.maxAgents} inbox agents</li>
                  </ul>
                </div>
                <SafeLink
                  to="/register"
                  className="inline-flex items-center justify-center h-9 rounded-full bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937]"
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
  const accent = brandTokens.colors.accent || '#17823E';
  const primary = brandTokens.colors.primary || '#141414';

  return (
    <div className="divide-y divide-[#E5E7EB]">
      {page.sections
        .filter((s) => s.visible)
        .map((sec) => {
          if (sec.type === 'hero_centered') {
            return (
              <section key={sec.id} className="max-w-5xl mx-auto px-6 py-20 text-center space-y-6">
                {sec.eyebrow && (
                  <span className="eyebrow-pill inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
                    {sec.eyebrow}
                  </span>
                )}
                {sec.heading && (
                  <h1 className="font-marketing text-4xl md:text-6xl font-bold tracking-tighter text-[#111827] leading-[1.06]">
                    {sec.heading}
                  </h1>
                )}
                {sec.subheading && (
                  <p className="text-base md:text-lg text-[#6B7280] max-w-2xl mx-auto leading-relaxed">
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
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#FAFAFA] text-[#111827] text-sm font-semibold"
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
                      className="mx-auto rounded-2xl border border-[#E5E7EB] max-h-[440px] object-cover shadow-sm"
                    />
                  </div>
                )}
              </section>
            );
          }

          if (sec.type === 'stat_strip') {
            return (
              <section key={sec.id} className="bg-[#F8F9FB]">
                <div className="max-w-6xl mx-auto px-6 py-10 grid grid-cols-2 md:grid-cols-4 gap-4">
                  {(sec.items ?? []).map((it) => (
                    <Card key={it.id} className="p-5 bg-white">
                      <p className="kpi-serif text-3xl font-medium text-[#111827]">{it.stat ?? it.title}</p>
                      <p className="text-xs font-semibold text-[#111827] mt-1">{it.title}</p>
                      {it.description && <p className="text-[11px] text-[#6B7280] mt-0.5">{it.description}</p>}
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
                  {sec.eyebrow && <span className="eyebrow-pill mb-3">{sec.eyebrow}</span>}
                  {sec.heading && (
                    <h2 className="font-marketing text-3xl md:text-4xl font-bold tracking-tighter text-[#111827]">
                      {sec.heading}
                    </h2>
                  )}
                  {sec.subheading && <p className="text-sm text-[#6B7280] mt-2">{sec.subheading}</p>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {(sec.items ?? []).map((it) => (
                    <Card key={it.id} className="p-6 rounded-2xl space-y-2 border-[#E5E7EB]">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: accent }} />
                        <h3 className="text-base font-bold text-[#111827]">{it.title}</h3>
                      </div>
                      {it.description && <p className="text-sm text-[#6B7280] leading-relaxed">{it.description}</p>}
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
              <section key={sec.id} className="bg-[#F8F9FB]">
                <div className="max-w-6xl mx-auto px-6 py-16 space-y-8">
                  <div className="max-w-2xl">
                    {sec.eyebrow && <span className="eyebrow-pill mb-3">{sec.eyebrow}</span>}
                    {sec.heading && (
                      <h2 className="font-marketing text-3xl font-bold tracking-tighter text-[#111827]">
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
                              ? 'bg-white border-[#111827] shadow-sm'
                              : 'bg-white/60 border-[#E5E7EB] hover:border-[#9CA3AF]'
                          }`}
                        >
                          {st.badge && (
                            <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: accent }}>
                              {st.badge}
                            </p>
                          )}
                          <p className="text-sm font-semibold text-[#111827] mt-0.5">{st.title}</p>
                        </button>
                      ))}
                    </div>
                    {active && (
                      <Card className="lg:col-span-7 p-6 bg-white rounded-2xl space-y-4">
                        <h3 className="text-lg font-bold text-[#111827]">{active.title}</h3>
                        {active.description && <p className="text-sm text-[#6B7280]">{active.description}</p>}
                        {active.bullets && active.bullets.length > 0 && (
                          <ul className="space-y-2 text-xs text-[#374151]">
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
              <section key={sec.id} className="bg-[#F8F9FB]">
                <div className="max-w-6xl mx-auto px-6 py-16 space-y-6">
                  {sec.heading && (
                    <h2 className="font-marketing text-3xl font-bold tracking-tighter text-[#111827]">
                      {sec.heading}
                    </h2>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
                    {(sec.items ?? []).map((tile) => (
                      <div
                        key={tile.id}
                        className="rounded-xl border border-[#E5E7EB] bg-white px-3 py-3 flex items-center gap-2.5"
                      >
                        <ProviderIcon provider={tile.icon ?? tile.id} size={18} />
                        <span className="text-xs font-medium text-[#111827] truncate">{tile.title}</span>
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
                  <h2 className="font-marketing text-3xl font-bold tracking-tighter text-[#111827] text-center">
                    {sec.heading}
                  </h2>
                )}
                <div className="divide-y divide-[#E5E7EB] border-y border-[#E5E7EB]">
                  {(sec.items ?? []).map((q) => {
                    const isOpen = openFaq === q.id;
                    return (
                      <div key={q.id} className="py-4">
                        <button
                          type="button"
                          onClick={() => setOpenFaq(isOpen ? null : q.id)}
                          className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-[#111827]"
                        >
                          <span>{q.title}</span>
                          <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                        {isOpen && q.description && (
                          <p className="text-sm text-[#6B7280] mt-2 leading-relaxed">{q.description}</p>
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
                  <h2 className="font-marketing text-3xl font-bold tracking-tight text-[#111827]">
                    {sec.heading}
                  </h2>
                )}
                {sec.subheading && <p className="text-sm text-[#6B7280]">{sec.subheading}</p>}
                <div className="space-y-3 text-sm text-[#374151] leading-relaxed">
                  {(sec.bodyParagraphs ?? []).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </section>
            );
          }

          // cta_banner
          return (
            <section key={sec.id} className="bg-[#111827] text-white">
              <div className="max-w-4xl mx-auto px-6 py-16 text-center space-y-5">
                {sec.heading && (
                  <h2 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter">
                    {sec.heading}
                  </h2>
                )}
                {sec.subheading && <p className="text-sm text-zinc-300 max-w-xl mx-auto">{sec.subheading}</p>}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  {sec.ctaPrimary && (
                    <SafeLink
                      to={sec.ctaPrimary.to}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[#10B981] hover:bg-[#1fc75d] text-[#111827] text-sm font-bold"
                    >
                      {sec.ctaPrimary.label} <ArrowRight className="h-4 w-4" />
                    </SafeLink>
                  )}
                  {sec.ctaSecondary && (
                    <SafeLink
                      to={sec.ctaSecondary.to}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-zinc-700 hover:bg-zinc-800 text-white text-sm font-semibold"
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
