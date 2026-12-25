import { motion, useReducedMotion } from 'framer-motion';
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
import { HoverFeatureGrid } from '../../components/ui/hover-feature-grid';
import { LogoMarquee } from '../../components/ui/logo-marquee';
import { OrbitCta } from '../../components/ui/orbit-cta';
import { ProviderIcon } from '../../components/ui/ProviderIcon';
import { EASE, lightPanel, PixelDust, Reveal } from '../../components/marketing/motion';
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
  const reduce = useReducedMotion();
  const signedIn = useAuthStore((s) => Boolean(s.accessToken && s.user));

  // A home page published from the admin area's Website Studio replaces this one
  if (
    config.pages.home &&
    JSON.stringify(config.pages.home) !== JSON.stringify(DEFAULT_WEBSITE_HOME_PAGE)
  ) {
    return <PublicSectionRenderer page={config.pages.home} brandTokens={config.brandTokens} />;
  }

  return (
    <div onPointerMove={lightPanel}>
      {/* 1. Hero */}
      <section className="relative isolate overflow-hidden">
        <div aria-hidden="true" className="site-floor absolute inset-0 -z-10" />
        <PixelDust className="absolute inset-0 -z-10 h-full w-full" />
        <div className="mx-auto grid max-w-[90rem] items-center gap-10 px-6 pb-10 pt-12 lg:min-h-[min(48rem,calc(100dvh-10rem))] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-4 lg:px-12 lg:pt-6">
          <div className="relative z-10">
            <p className="eyebrow">Autonomous AI Sales &amp; Lead Management SaaS</p>
            <h1 className="mt-6 font-display text-[clamp(2.75rem,1.6rem+4.4vw,5.25rem)] font-medium leading-[0.98] tracking-[-0.04em] text-ink">
              Your AI Sales Team.
              <br />
              Always{' '}
              <span className="inline-flex items-baseline text-leaf-500">
                <span className="sr-only">O</span>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="inline-block h-[0.75em] w-[0.75em] translate-y-[0.04em] mr-[0.02em]">
                  <path d="M12 2.75V11.25" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                  <path d="M17.3 5.7C19.55 7.25 21 9.85 21 12.8C21 17.75 16.97 21.75 12 21.75C7.03 21.75 3 17.75 3 12.8C3 9.85 4.45 7.25 6.7 5.7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
                n.
              </span>
            </h1>
            <p className="site-lead mt-6 max-w-xl">
              Neqtra AI connects your communication channels, classifies incoming lead intent,
              drafts grounded replies from your company knowledge base, and books qualified
              meetings — with human approval or full autonomy.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to={signedIn ? '/app' : '/register'} className="btn-go min-h-[3.25rem] px-7">
                {signedIn ? 'Open Dashboard' : 'Deploy your first AI agent'}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/features" className="btn-line min-h-[3.25rem] px-7">
                <Sparkles className="h-4 w-4 text-leaf-500" />
                <span>Explore architecture</span>
              </Link>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-ink3">
              {['Strict tenant isolation', 'OpenAI, Gemini, Anthropic & Ollama', 'Zero hallucinated pricing'].map((point) => (
                <li key={point} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-leaf-500" /> {point}
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:-mr-8">
            <HeroIntelligenceDiagram />
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-6 pb-12">
          <LogoMarquee
            title="Works with the tools you already send from"
            duration={34}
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
              renderIcon: <ProviderIcon provider={tool.key} size={20} />,
            }))}
          />
        </div>
      </section>

      {/* 2. Impact Metrics Strip */}
      <section className="border-y border-line bg-well">
        <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-x-6 gap-y-10 px-6 py-14 lg:grid-cols-4">
          {[
            { value: '< 2 min', label: 'Median reply turnaround time' },
            { value: '11 Intents', label: 'Structured reply classifications' },
            { value: '7 Agents', label: 'Purpose-built AI sales roles' },
            { value: 'AES-256', label: 'Server-side credential encryption' },
          ].map((metric) => (
            <div key={metric.label} className="flex flex-col-reverse justify-end border-l border-line2 pl-5">
              <dt className="mt-2 text-sm text-ink3">{metric.label}</dt>
              <dd className="font-display text-3xl font-medium tracking-tight text-ink tabular-nums lg:text-[2.5rem]">
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 3. Interactive "How It Works" Live Pipeline Showcase */}
      <InteractivePipelineSection />

      {/* AI Receptionist */}
      <section className="border-t border-line bg-well">
        <div className="mx-auto grid max-w-6xl gap-14 px-6 py-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:py-32">
          <div>
            <h2 className="site-title">Your phone, answered day and night</h2>
            <p className="site-lead mt-5">
              The AI receptionist picks up when you can’t. It answers from what you wrote about your
              business, takes a message for everything else, and sends you a summary after each call.
            </p>
            <ul className="mt-7 space-y-3.5 text-ink2">
              {[
                'Keep your number: forward its calls to the receptionist',
                'Tells every caller that it is an AI and that the call is recorded',
                'Alerts your team when someone wants a call back',
              ].map((point) => (
                <li key={point} className="flex items-start gap-3">
                  <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-leaf-500" /> {point}
                </li>
              ))}
            </ul>
            <Link to={signedIn ? '/app/receptionist' : '/register'} className="btn-go mt-9">
              Set up your receptionist <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <ExampleCall />
        </div>
      </section>

      {/* 4. Platform Capabilities Grid */}
      <section className="border-t border-line">
        <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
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
      <section className="border-t border-line">
        <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
          <div className="max-w-3xl">
            <p className="eyebrow">Control &amp; Governance</p>
            <h2 className="site-title mt-4">Three execution modes, configured per agent</h2>
            <p className="site-lead mt-5">
              Start with human-in-the-loop oversight and dial up autonomy per channel, keyword, or
              sender as trust grows.
            </p>
          </div>

          <div className="mt-14 grid gap-5 md:grid-cols-3">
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
            ].map((item, i) => (
              <div key={item.title} className={`panel flex flex-col p-7 ${item.highlight ? 'panel-live' : ''}`}>
                {/* How much runs without a person */}
                <div aria-hidden="true" className="flex h-14 items-end gap-1.5">
                  {Array.from({ length: 12 }, (_, bar) => (
                    <motion.span
                      key={bar}
                      className={`flex-1 origin-bottom rounded-sm ${bar < (i + 1) * 4 ? 'bg-strong' : 'bg-well3'}`}
                      style={{ height: `${28 + bar * 6.5}%` }}
                      initial={reduce ? false : { scaleY: 0 }}
                      whileInView={{ scaleY: 1 }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.6, delay: i * 0.15 + bar * 0.035, ease: EASE }}
                    />
                  ))}
                </div>
                <div className="mt-7 flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink3">{item.mode}</span>
                  <span className={item.highlight ? 'font-medium text-leaf-600' : 'text-ink2'}>{item.badge}</span>
                </div>
                <h3 className="mt-2 font-display text-2xl font-medium text-ink">{item.title}</h3>
                <p className="mt-3 leading-relaxed text-ink2">{item.desc}</p>
                <p className="mt-auto flex items-center gap-2.5 pt-7 text-sm font-medium text-ink">
                  <ShieldCheck className="h-4 w-4 text-leaf-500" />
                  {item.guardrail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 7. Built For Agencies, Sales Teams & Founders */}
      <section className="border-t border-line bg-well">
        <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
          <p className="eyebrow">Built For Modern Revenue Teams</p>
          <h2 className="site-title mt-4 max-w-3xl">
            Designed for how you actually run outbound &amp; inbound
          </h2>

          <div className="mt-14 border-b border-line">
            {BUILT_FOR.map((persona) => {
              const Icon = persona.icon;
              return (
                <Reveal
                  key={persona.audience}
                  className="grid gap-x-10 gap-y-5 border-t border-line py-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,5fr)_minmax(0,5fr)]"
                >
                  <p className="flex items-center gap-3 self-start text-ink3">
                    <span className="grid h-11 w-11 place-items-center rounded-xl border border-line2 bg-surface text-leaf-500">
                      <Icon className="h-5 w-5" />
                    </span>
                    {persona.audience}
                  </p>
                  <div>
                    <h3 className="font-display text-2xl font-medium leading-snug text-ink">{persona.headline}</h3>
                    <p className="mt-3 leading-relaxed text-ink2">{persona.desc}</p>
                  </div>
                  <ul className="space-y-3 lg:pt-1.5">
                    {persona.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-3 text-ink2">
                        <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-leaf-500" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. Ecosystem & Integrations Hub */}
      <section className="border-t border-line">
        <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
          <div className="max-w-3xl">
            <p className="eyebrow">Integrations Ecosystem</p>
            <h2 className="site-title mt-4">Official, encrypted, health-monitored connections</h2>
            <p className="site-lead mt-5">
              All OAuth tokens and API keys are encrypted server-side with AES-256-GCM and marked
              active only after real health verification succeeds.
            </p>
            <p className="mt-5 flex items-center gap-2.5 text-sm font-medium text-ink">
              <Lock className="h-4 w-4 text-leaf-500" />
              AES-256-GCM Encrypted
            </p>
          </div>

          <div className="mt-14 grid gap-5 md:grid-cols-2">
            {INTEGRATION_GROUPS.map((group) => (
              <div key={group.title} className="panel p-7">
                <h3 className="font-display text-xl font-medium text-ink">{group.title}</h3>
                <ul className="mt-6 flex flex-wrap gap-2.5">
                  {group.items.map((item) => (
                    <li
                      key={`${group.title}-${item.name}`}
                      className="flex items-center gap-2.5 rounded-xl border border-line bg-well2 px-3.5 py-2.5 text-sm font-medium text-ink"
                    >
                      <ProviderIcon provider={item.key} size={18} />
                      {item.name}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 9. Transparent Pricing Preview */}
      <div className="border-t border-line bg-well">
        <LandingPricingSection />
      </div>

      {/* 10. Interactive FAQ */}
      <LandingFaqSection />

      {/* 11. Final Conversion CTA — Orbit CTA */}
      <section className="border-t border-line">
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

const CALL = [
  ['Maya', 'Thanks for calling Smile Dental. I’m Maya, an AI assistant, and this call is recorded. How can I help you?'],
  ['Caller', 'How much is a check-up?'],
  ['Maya', 'A check-up is 500 rupees. We’re open Monday to Saturday, 9 to 6. Shall I ask the clinic to call you back?'],
  ['Caller', 'Yes please, tomorrow morning.'],
];

/** The lines come in one after the other, like the call itself. */
function ExampleCall() {
  const reduce = useReducedMotion();
  const line = (i: number) => ({
    initial: reduce ? false : { opacity: 0, y: 14 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, margin: '0px 0px -15% 0px' },
    transition: { duration: 0.5, delay: 0.2 + i * 0.75, ease: EASE },
  });
  return (
    <div className="panel panel-live p-6 sm:p-8">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-ink3">Example call</p>
        <div aria-hidden="true" className="flex h-9 items-center gap-1">
          {[14, 26, 18, 34, 22, 30, 12, 24, 36, 20, 28, 16].map((height, i) => (
            <span
              key={i}
              className="voice-bar w-1 rounded-full bg-leaf-500"
              style={{ height, animationDelay: `${-i * 0.23}s`, animationDuration: `${0.8 + (i % 4) * 0.2}s` }}
            />
          ))}
        </div>
      </div>
      <dl className="mt-6 space-y-4">
        {CALL.map(([who, words], i) => (
          <motion.div key={words} {...line(i)} className={who === 'Maya' ? 'pr-8 sm:pr-14' : 'pl-8 text-right sm:pl-14'}>
            <dt className="mb-1.5 text-sm text-ink3">{who}</dt>
            <dd
              className={`inline-block rounded-2xl px-4 py-3 text-left leading-relaxed ${
                who === 'Maya' ? 'rounded-tl-md bg-well2 text-ink' : 'rounded-tr-md bg-strong text-white'
              }`}
            >
              {words}
            </dd>
          </motion.div>
        ))}
      </dl>
      <motion.p {...line(CALL.length)} className="mt-7 border-t border-line pt-5 leading-relaxed text-ink2">
        <span className="font-semibold text-ink">You get:</span> Asked the price of a check-up. Wants a call back
        tomorrow morning.
      </motion.p>
    </div>
  );
}
