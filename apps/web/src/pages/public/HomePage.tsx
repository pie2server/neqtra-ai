import { Link } from 'react-router-dom';
import { DEFAULT_WEBSITE_HOME_PAGE } from '@neqtra/types';
import { PublicSectionRenderer } from '../../components/cms/PublicSectionRenderer';
import { usePublicWebsiteConfig } from '../../hooks/useExperienceConfig';
import {
  ArrowRight,
  Bot,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Headphones,
  Inbox,
  Lock,
  Rocket,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { Card } from '../../components/ui/Primitives';
import { HoverFeatureGrid } from '../../components/ui/hover-feature-grid';
import { LogoMarquee } from '../../components/ui/logo-marquee';
import { OrbitCta } from '../../components/ui/orbit-cta';
import { ProviderIcon } from '../../components/ui/ProviderIcon';
import { HeroIntelligenceDiagram } from '../../components/marketing/HeroIntelligenceDiagram';
import {
  AgentsShowcaseSection,
  InteractivePipelineSection,
  LandingFaqSection,
  LandingPricingSection,
} from '../../components/marketing/LandingInteractiveSections';
import { useAuthStore } from '../../store/auth';

const CAPABILITIES = [
  {
    icon: Inbox,
    title: 'Unified Multi-Channel Inbox',
    desc: 'Consolidate Gmail, Outlook, SMTP/IMAP, Instantly, Smartlead, and Lemlist replies into one real-time workspace.',
  },
  {
    icon: Bot,
    title: '7 Specialized AI Sales Agents',
    desc: 'Deploy dedicated agents for replies, lead qualification, follow-ups, meeting booking, support, research, and classification.',
  },
  {
    icon: ShieldCheck,
    title: 'Configurable Execution Modes',
    desc: 'Run agents in Suggest Only, Approval Required, or Autonomous mode per channel with strict guardrails.',
  },
  {
    icon: CalendarCheck,
    title: 'Verified AI Meeting Booking',
    desc: 'Check real-time availability across Google Calendar, Microsoft Calendar, Cal.com, and Calendly before confirming slots.',
  },
  {
    icon: Workflow,
    title: 'Visual Follow-Up Automation',
    desc: 'Trigger condition-aware workflows, CRM updates, human approvals, and optional n8n webhooks automatically.',
  },
  {
    icon: Sparkles,
    title: 'Multi-Tenant Agency Ready',
    desc: 'Isolate client workspaces, knowledge bases, credentials, and usage credits with enterprise RBAC.',
  },
];

const BUILT_FOR = [
  {
    icon: Building2,
    audience: 'Lead Gen Agencies',
    headline: 'Booked meetings for every client account',
    desc: 'Run isolated workspaces per client with separate knowledge bases, OAuth connections, credit limits, and approval queues.',
    bullets: [
      'Up to 25+ isolated client workspaces',
      'Per-client AI credit budgets & reporting',
      '1-click manager approval from app or Slack',
    ],
  },
  {
    icon: Headphones,
    audience: 'Sales & SDR Teams',
    headline: 'Agents handle replies, reps take the calls',
    desc: 'Stop losing hot outbound replies to slow response times. Neqtra triages, qualifies, and books demos while your reps close.',
    bullets: [
      'Responds to warm replies in under 2 minutes',
      'Auto-syncs lead stages to HubSpot & Salesforce',
      'Zero hallucinated pricing or unapproved claims',
    ],
  },
  {
    icon: Rocket,
    audience: 'Founders & Operators',
    headline: 'Wake up to verified demos on your calendar',
    desc: 'Connect your outbound tools and calendar once, upload your deck and FAQ, and let Neqtra run your inbox 24/7.',
    bullets: [
      'Live in under 3 minutes with guided setup',
      'Start in Suggest Only, graduate to Autonomous',
      'Works with OpenAI, Gemini, Claude & Ollama',
    ],
  },
];

const INTEGRATION_GROUPS = [
  {
    title: 'Email & Outbound',
    items: [
      { key: 'gmail', name: 'Gmail' },
      { key: 'outlook', name: 'Outlook' },
      { key: 'smartlead', name: 'Smartlead' },
      { key: 'instantly', name: 'Instantly' },
      { key: 'lemlist', name: 'Lemlist' },
      { key: 'smtp', name: 'SMTP / IMAP' },
    ],
  },
  {
    title: 'Calendar & Scheduling',
    items: [
      { key: 'googlecalendar', name: 'Google Calendar' },
      { key: 'outlook', name: 'Microsoft 365' },
      { key: 'calendly', name: 'Calendly & Cal.com' },
    ],
  },
  {
    title: 'CRM & Messaging',
    items: [
      { key: 'hubspot', name: 'HubSpot' },
      { key: 'salesforce', name: 'Salesforce' },
      { key: 'pipedrive', name: 'Pipedrive' },
      { key: 'slack', name: 'Slack' },
      { key: 'whatsapp', name: 'WhatsApp' },
      { key: 'linkedin', name: 'LinkedIn' },
    ],
  },
  {
    title: 'Automation & Webhooks',
    items: [
      { key: 'n8n', name: 'n8n Workflows' },
      { key: 'webhook', name: 'Signed Webhooks' },
    ],
  },
];

export function HomePage() {
  const { config } = usePublicWebsiteConfig();
  const signedIn = useAuthStore((s) => Boolean(s.accessToken && s.user));

  // A home page published from the admin area's Website Studio replaces this one
  if (
    config.pages.home &&
    JSON.stringify(config.pages.home) !== JSON.stringify(DEFAULT_WEBSITE_HOME_PAGE)
  ) {
    return <PublicSectionRenderer page={config.pages.home} brandTokens={config.brandTokens} />;
  }

  return (
    <div>
      {/* 1. Hero Section (Viewport-Locked) */}
      <section className="border-b border-[#E5E7EB] bg-[#F8F9FB] lg:h-[calc(100vh-4.75rem)] lg:min-h-[600px] lg:max-h-[840px] flex flex-col justify-between overflow-hidden">
        <div className="flex-1 flex items-center min-h-0">
          <div className="max-w-6xl w-full mx-auto px-6 py-8 lg:py-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-8 items-center">
              <div className="lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1 text-xs font-medium text-[#374151] shadow-[0_1px_2px_rgba(16,24,40,0.04)] mb-4">
                  <span className="h-2 w-2 rounded-full bg-[#39C95A]" />
                  Autonomous AI Sales &amp; Lead Management SaaS
                </div>
                <h1 className="text-4xl sm:text-5xl xl:text-[60px] font-display font-bold tracking-[-0.03em] text-[#171717] leading-[1.05]">
                  Your AI Sales Team.
                  <br />
                  Always{' '}
                  <span className="inline-flex items-baseline text-[#39C95A]">
                    <span className="sr-only">O</span>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      className="inline-block h-[0.75em] w-[0.75em] translate-y-[0.04em] mr-[0.02em]"
                    >
                      <path
                        d="M12 2.75V11.25"
                        stroke="currentColor"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                      />
                      <path
                        d="M17.3 5.7C19.55 7.25 21 9.85 21 12.8C21 17.75 16.97 21.75 12 21.75C7.03 21.75 3 17.75 3 12.8C3 9.85 4.45 7.25 6.7 5.7"
                        stroke="currentColor"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                      />
                    </svg>
                    n.
                  </span>
                </h1>
                <p className="mt-4 text-[15px] sm:text-base font-sans text-[#4B5563] leading-relaxed max-w-xl">
                  Neqtra AI connects your communication channels, classifies incoming lead intent,
                  drafts grounded replies from your company knowledge base, and books qualified
                  meetings — with human approval or full autonomy.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <Link
                    to={signedIn ? '/app' : '/register'}
                    className="group relative inline-flex h-12 items-center gap-4 overflow-hidden rounded-full border border-[#111111] bg-[#111111] pl-6 pr-[5px] text-[14.5px] font-medium text-white transition-colors duration-500 hover:border-[#2EB34D]"
                  >
                    <span
                      aria-hidden="true"
                      className="hero-cta-sweep pointer-events-none"
                    />
                    <span className="relative z-10 whitespace-nowrap text-white transition-colors duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:text-[#111111]">
                      {signedIn ? 'Open Dashboard' : 'Deploy your first AI agent'}
                    </span>
                    <span className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full">
                      <ArrowRight className="h-4 w-4 text-[#111111] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                  <Link
                    to="/features"
                    className="inline-flex h-12 items-center gap-2 rounded-full border border-[#C9C9C9] bg-transparent px-6 text-[14.5px] font-medium text-[#111111] transition-colors duration-200 hover:border-[#111111] hover:bg-white/70"
                  >
                    <Sparkles className="h-4 w-4 text-[#39C95A]" />
                    <span>Explore architecture</span>
                  </Link>
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-sans text-[#6B7280]">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#39C95A]" /> Strict tenant isolation
                  </span>
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#39C95A]" /> OpenAI, Gemini,
                    Anthropic &amp; Ollama
                  </span>
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#39C95A]" /> Zero hallucinated
                    pricing
                  </span>
                </div>
              </div>

              <div className="lg:col-span-6 flex items-center justify-center">
                <HeroIntelligenceDiagram />
              </div>
            </div>
          </div>
        </div>

        {/* Bottom-of-fold Provider Trust Marquee */}
        <div className="max-w-6xl w-full mx-auto px-6 pb-5 pt-1 shrink-0">
          <LogoMarquee
            title="Works with the tools you already send from"
            duration={30}
            logos={[
              { key: 'smartlead', name: 'Smartlead' },
              { key: 'instantly', name: 'Instantly' },
              { key: 'emailbison', name: 'EmailBison' },
              { key: 'plusvibe', name: 'Plusvibe' },
              { key: 'lemlist', name: 'Lemlist' },
              { key: 'gmail', name: 'Gmail' },
              { key: 'outlook', name: 'Outlook' },
              { key: 'hubspot', name: 'HubSpot' },
              { key: 'slack', name: 'Slack' },
            ].map((tool) => ({
              name: tool.name,
              renderIcon: <ProviderIcon provider={tool.key} size={18} />,
            }))}
          />
        </div>
      </section>

      {/* 2. Impact Metrics Strip */}
      <section className="border-b border-[#E5E7EB] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-10 grid grid-cols-2 lg:grid-cols-4 gap-6">
          {[
            { value: '< 2 min', label: 'Median reply turnaround time' },
            { value: '11 Intents', label: 'Structured reply classifications' },
            { value: '7 Agents', label: 'Purpose-built AI sales roles' },
            { value: 'AES-256', label: 'Server-side credential encryption' },
          ].map((metric) => (
            <div key={metric.label} className="text-center lg:text-left">
              <p className="text-2xl sm:text-3xl font-display font-bold text-[#171717] tabular-nums">
                {metric.value}
              </p>
              <p className="text-xs text-[#64748B] mt-1">{metric.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Interactive "How It Works" Live Pipeline Showcase */}
      <InteractivePipelineSection />

      {/* AI Receptionist */}
      <section className="border-t border-[#E5E7EB] bg-[#F8F9FB]">
        <div className="max-w-6xl mx-auto px-6 py-20 grid gap-10 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717]">
              Your phone, answered day and night
            </h2>
            <p className="text-sm text-[#4B5563] mt-3 leading-relaxed">
              The AI receptionist picks up when you can’t. It answers from what you wrote about your
              business, takes a message for everything else, and sends you a summary after each call.
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-[#374151]">
              {[
                'Keep your number: forward its calls to the receptionist',
                'Tells every caller that it is an AI and that the call is recorded',
                'Alerts your team when someone wants a call back',
              ].map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#2EB34D] shrink-0 mt-0.5" /> {point}
                </li>
              ))}
            </ul>
            <Link
              to={signedIn ? '/app/receptionist' : '/register'}
              className="mt-7 inline-flex h-11 items-center gap-2 rounded-full bg-[#111111] px-6 text-sm font-medium text-white hover:bg-[#2A2A2A] transition-colors"
            >
              Set up your receptionist <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <Card className="p-6 rounded-2xl">
            <p className="text-xs text-[#6B7280]">Example call</p>
            <dl className="mt-4 space-y-3.5 text-sm leading-relaxed">
              {[
                ['Maya', 'Thanks for calling Smile Dental. I’m Maya, an AI assistant, and this call is recorded. How can I help you?'],
                ['Caller', 'How much is a check-up?'],
                ['Maya', 'A check-up is 500 rupees. We’re open Monday to Saturday, 9 to 6. Shall I ask the clinic to call you back?'],
                ['Caller', 'Yes please, tomorrow morning.'],
              ].map(([who, words]) => (
                <div key={words} className="grid grid-cols-[4rem_1fr] gap-3">
                  <dt className="font-semibold text-[#171717]">{who}</dt>
                  <dd className="text-[#4B5563]">{words}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-5 border-t border-[#E5E7EB] pt-4 text-sm text-[#374151]">
              <span className="font-semibold">You get:</span> Asked the price of a check-up. Wants a call back
              tomorrow morning.
            </p>
          </Card>
        </div>
      </section>

      {/* 4. Platform Capabilities Grid */}
      <section className="border-t border-[#E5E7EB] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <HoverFeatureGrid
            eyebrow="Platform Capabilities"
            title="Engineered for high-velocity sales teams and agencies"
            subtitle="Every workflow is backed by structured JSON validation, real database records, and verifiable third-party integrations."
            columns={3}
            features={CAPABILITIES.map((cap) => ({
              title: cap.title,
              description: cap.desc,
              icon: cap.icon,
            }))}
          />
        </div>
      </section>

      {/* 5. Interactive 7 Specialized AI Sales Agents Showcase */}
      <AgentsShowcaseSection />

      {/* 6. Three Execution Modes (Control & Governance) */}
      <section className="border-t border-[#E5E7EB] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
              Control &amp; Governance
            </p>
            <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
              Three execution modes, configured per agent
            </h2>
            <p className="text-sm text-[#4B5563] mt-2 leading-relaxed">
              Start with human-in-the-loop oversight and dial up autonomy per channel, keyword, or
              sender as trust grows.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                mode: 'Mode 1',
                badge: 'Human-led',
                title: 'Suggest Only',
                desc: 'AI classifies intent and drafts personalized replies in the inbox sidebar. Your sales reps review and send.',
                guardrail: 'Zero automated sends',
              },
              {
                mode: 'Mode 2',
                badge: 'Most Popular',
                highlight: true,
                title: 'Approval Required',
                desc: 'AI queues ready-to-send responses in the Approval Queue. Managers approve, edit, or reject with one click.',
                guardrail: '1-click app & Slack review',
              },
              {
                mode: 'Mode 3',
                badge: 'Full Velocity',
                title: 'Autonomous',
                desc: 'AI responds, qualifies leads, updates CRM stages, and books verified meetings automatically within daily guardrails.',
                guardrail: 'Daily caps + keyword escalation',
              },
            ].map((item) => (
              <Card
                key={item.title}
                className={`p-6 flex flex-col justify-between ${
                  item.highlight
                    ? 'border-[#39C95A] ring-1 ring-[#39C95A]/30 shadow-[0_14px_34px_-14px_rgba(57,201,90,0.2)]'
                    : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-[#64748B]">
                      {item.mode}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        item.highlight
                          ? 'bg-[#EFFAF1] text-[#2EB34D] border border-[#C8EED0]'
                          : 'bg-[#F1F5F9] text-[#475569]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <h3 className="text-lg font-display font-bold text-[#171717] mt-3">
                    {item.title}
                  </h3>
                  <p className="text-sm text-[#4B5563] mt-2 leading-relaxed">{item.desc}</p>
                </div>

                <div className="mt-5 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs font-medium text-[#171717]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#2EB34D]" />
                  {item.guardrail}
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 7. Built For Agencies, Sales Teams & Founders */}
      <section className="border-t border-[#E5E7EB] bg-[#F8F9FB]">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
              Built For Modern Revenue Teams
            </p>
            <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
              Designed for how you actually run outbound &amp; inbound
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {BUILT_FOR.map((persona) => {
              const Icon = persona.icon;
              return (
                <Card key={persona.audience} className="p-6 bg-white flex flex-col justify-between">
                  <div>
                    <div className="inline-flex items-center gap-2 rounded-full bg-[#EFFAF1] border border-[#C8EED0] px-3 py-1 text-[11px] font-semibold text-[#2EB34D] mb-4">
                      <Icon className="h-3.5 w-3.5" />
                      {persona.audience}
                    </div>
                    <h3 className="text-lg font-display font-bold text-[#171717] leading-snug">
                      {persona.headline}
                    </h3>
                    <p className="text-sm text-[#4B5563] mt-2 leading-relaxed">{persona.desc}</p>
                  </div>

                  <ul className="mt-5 pt-4 border-t border-[#F1F5F9] space-y-2">
                    {persona.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2 text-xs text-[#374151]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#39C95A] shrink-0 mt-0.5" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. Ecosystem & Integrations Hub */}
      <section className="border-t border-[#E5E7EB] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
                Integrations Ecosystem
              </p>
              <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
                Official, encrypted, health-monitored connections
              </h2>
              <p className="text-sm text-[#4B5563] mt-2 leading-relaxed">
                All OAuth tokens and API keys are encrypted server-side with AES-256-GCM and marked
                active only after real health verification succeeds.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-3.5 py-1.5 text-xs font-medium text-[#475569] self-start">
              <Lock className="h-3.5 w-3.5 text-[#2EB34D]" />
              AES-256-GCM Encrypted
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {INTEGRATION_GROUPS.map((group) => (
              <Card key={group.title} className="p-6">
                <h3 className="text-sm font-display font-bold text-[#171717] mb-4">
                  {group.title}
                </h3>
                <div className="flex flex-wrap gap-2.5">
                  {group.items.map((item) => (
                    <div
                      key={`${group.title}-${item.name}`}
                      className="inline-flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#1E293B]"
                    >
                      <ProviderIcon provider={item.key} size={15} />
                      <span>{item.name}</span>
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 9. Transparent Pricing Preview */}
      <div className="border-t border-[#E5E7EB] bg-white">
        <LandingPricingSection />
      </div>

      {/* 10. Interactive FAQ */}
      <LandingFaqSection />

      {/* 11. Final Conversion CTA — Orbit CTA */}
      <section className="border-t border-[#E5E7EB] bg-white px-6 py-10">
        <OrbitCta
          title="Turn every inbound reply into a booked meeting."
          description="Provision your isolated Neqtra AI workspace in seconds. Connect your inbox, upload your knowledge base, and deploy your first AI sales agent today."
          ctaLabel={signedIn ? 'Open Dashboard' : 'Start free'}
          ctaTo={signedIn ? '/app' : '/register'}
          secondaryLabel="Talk to sales"
          secondaryTo="/contact"
        />
      </section>
    </div>
  );
}
