import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  CalendarCheck,
  Check,
  Database,
  FileSearch,
  Headphones,
  Inbox,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
} from 'lucide-react';
import { Card } from '../ui/Primitives';
import { cn } from '../../lib/cn';
import { SignUpLink } from '../SignUpLink';
import { CenteredFaq } from '../ui/centered-faq';

/* -------------------------------------------------------------------------- */
/* 1. Interactive "How It Works" Live Pipeline Showcase                       */
/* -------------------------------------------------------------------------- */

const WORKFLOW_STEPS = [
  {
    id: 'capture',
    step: '01',
    title: 'Capture every inbound reply',
    desc: 'Replies from Gmail, Outlook, Smartlead, Instantly, and Lemlist stream into one real-time workspace via SSE.',
    badge: 'Unified Multi-Channel Inbox',
    previewTitle: 'Incoming Prospect Reply',
    previewMeta: 'sarah@chen.co · via Smartlead → Gmail',
    previewBody:
      '“We’re scaling our outbound team to 12 reps this quarter. Can Neqtra handle reply approvals in Slack and book directly on Google Calendar?”',
    previewFooterLeft: 'Thread synced · 0.3s',
    previewFooterRight: 'CRM Lead Matched',
  },
  {
    id: 'classify',
    step: '02',
    title: 'Classify intent & ground in RAG',
    desc: 'The AI Engine categorizes intent across 11 structured labels and retrieves exact facts from your PDFs, docs, URLs, and FAQs.',
    badge: 'Zero Hallucinated Pricing',
    previewTitle: 'Intent & Knowledge Grounding',
    previewMeta: 'Intent: Interested (96%) · Budget Signal Detected',
    previewBody:
      'Retrieved 2 verified chunks from “Neqtra_Enterprise_FAQ.pdf” & “Pricing_2026.md”. Confidence threshold passed — no invented claims.',
    previewFooterLeft: 'Model: Gemini / OpenAI / Claude',
    previewFooterRight: 'JSON Schema Validated',
  },
  {
    id: 'approve',
    step: '03',
    title: 'Approve in 1 click — or run autonomously',
    desc: 'Choose Suggest Only, Approval Required, or Autonomous mode per agent with daily send caps and sensitive-topic escalation.',
    badge: 'Configurable Execution Modes',
    previewTitle: 'Ready-to-Send Grounded Draft',
    previewMeta: 'Mode: Approval Required · Queued in App & Slack',
    previewBody:
      '“Hi Sarah — yes! Neqtra supports 1-click Slack approvals and checks live Google Calendar slots before confirming. Does Thu at 10:30 AM EST work?”',
    previewFooterLeft: 'Drafted in 1.4s',
    previewFooterRight: 'Approved & Sent',
  },
  {
    id: 'book',
    step: '04',
    title: 'Book verified meetings & update CRM',
    desc: 'Checks live calendar availability across Google, Microsoft, Cal.com, or Calendly, books the slot, and updates HubSpot/Salesforce.',
    badge: 'Verified Calendar Booking',
    previewTitle: 'Meeting Confirmed & Synced',
    previewMeta: 'Thu 10:30 AM EST · Google Calendar + HubSpot',
    previewBody:
      'Calendar invite dispatched to sarah@chen.co, deal stage advanced to “Demo Scheduled”, and follow-up reminder armed for 24h prior.',
    previewFooterLeft: 'Double-booking prevented',
    previewFooterRight: 'Pipeline Updated',
  },
];

export function InteractivePipelineSection() {
  const [activeId, setActiveId] = useState(WORKFLOW_STEPS[0].id);
  const active = WORKFLOW_STEPS.find((s) => s.id === activeId) ?? WORKFLOW_STEPS[0];

  return (
    <section className="max-w-6xl mx-auto px-6 py-20">
      <div className="max-w-2xl mb-12">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
          How It Works
        </p>
        <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
          From cold reply to booked meeting in under two minutes
        </h2>
        <p className="text-sm text-[#4B5563] mt-3 leading-relaxed">
          Click through each stage of the Neqtra AI intelligence pipeline to see how replies are
          triaged, grounded, approved, and converted.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Clickable Steps */}
        <div className="lg:col-span-6 space-y-3">
          {WORKFLOW_STEPS.map((item) => {
            const isActive = item.id === active.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveId(item.id)}
                className={cn(
                  'w-full text-left rounded-2xl border p-5 transition-all',
                  isActive
                    ? 'bg-white border-[#39C95A] shadow-[0_12px_30px_-10px_rgba(57,201,90,0.2)]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-white hover:border-[#CBD5E1]'
                )}
              >
                <div className="flex items-start gap-3.5">
                  <span
                    className={cn(
                      'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold transition-colors',
                      isActive
                        ? 'bg-[#2EB34D] text-white'
                        : 'bg-white border border-[#E2E8F0] text-[#64748B]'
                    )}
                  >
                    {item.step}
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171717]">{item.title}</h3>
                    <p className="text-xs text-[#4B5563] mt-1 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right: Live Interactive Preview Stage */}
        <div className="lg:col-span-6 lg:sticky lg:top-24">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#171717] via-[#1E241F] to-[#171717] p-6 sm:p-8 text-white shadow-[0_24px_60px_-16px_rgba(23,23,23,0.35)]">
            <div
              className="pointer-events-none absolute -top-20 -right-20 h-64 w-64 rounded-full opacity-30 blur-3xl"
              style={{ background: 'radial-gradient(circle, #39C95A 0%, transparent 70%)' }}
            />

            <div className="relative z-10 flex items-center justify-between gap-2 pb-5 border-b border-white/10">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-3 py-1 text-[11px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {active.badge}
              </span>
              <span className="text-[11px] font-mono text-white/50">STEP {active.step} / 04</span>
            </div>

            <div className="relative z-10 mt-6 rounded-2xl bg-white/[0.06] border border-white/10 backdrop-blur-md p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="text-base font-display font-bold text-white">
                    {active.previewTitle}
                  </h4>
                  <p className="text-xs text-emerald-200/70 mt-0.5">{active.previewMeta}</p>
                </div>
                <div className="h-8 w-8 rounded-xl bg-white flex items-center justify-center p-1.5 shrink-0">
                  <img src="/neqtra-mark.png" alt="" className="h-5 w-auto object-contain" />
                </div>
              </div>

              <p className="text-sm text-white/85 leading-relaxed bg-black/20 rounded-xl p-4 border border-white/[0.06]">
                {active.previewBody}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-emerald-200/75">
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                  {active.previewFooterLeft}
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                  <Check className="h-3.5 w-3.5" />
                  {active.previewFooterRight}
                </span>
              </div>
            </div>

            {/* Step progress bar */}
            <div className="relative z-10 mt-6 grid grid-cols-4 gap-2">
              {WORKFLOW_STEPS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveId(s.id)}
                  aria-label={`View step ${s.step}: ${s.title}`}
                  className={cn(
                    'h-1.5 rounded-full transition-all',
                    s.id === active.id ? 'bg-emerald-400' : 'bg-white/15 hover:bg-white/30'
                  )}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Interactive 7 Specialized AI Sales Agents Explorer                      */
/* -------------------------------------------------------------------------- */

const AI_AGENTS = [
  {
    id: 'reply',
    name: 'Sales Reply Agent',
    shortName: 'Sales Reply',
    icon: MailCheck,
    tagline: 'Answers prospect questions accurately in seconds',
    desc: 'Reads full thread history, retrieves verified facts from your tenant RAG knowledge base, and drafts or sends crisp, on-brand replies.',
    triggers: ['Inbound email or SMS reply', 'Pricing or feature question', 'Objection handling'],
    output: 'Grounded reply sent or queued for 1-click approval',
  },
  {
    id: 'qualify',
    name: 'Lead Qualification Agent',
    shortName: 'Qualification',
    icon: UserCheck,
    tagline: 'Scores every lead against BANT & MEDDIC criteria',
    desc: 'Extracts budget, authority, need, and timeline signals from live replies and automatically updates lead scores and CRM pipeline stages.',
    triggers: ['New inbound conversation', 'Multi-turn discovery reply'],
    output: 'Structured qualification score + CRM stage update',
  },
  {
    id: 'followup',
    name: 'Follow-Up Agent',
    shortName: 'Follow-Ups',
    icon: RefreshCw,
    tagline: 'Chases quiet threads until they book or opt out',
    desc: 'Detects “check back next month” or silent interested prospects and executes condition-aware follow-up sequences automatically.',
    triggers: ['No reply after 48 hours', 'Deferred timeline mention'],
    output: 'Contextual follow-up scheduled & executed',
  },
  {
    id: 'booking',
    name: 'Meeting Booking Agent',
    shortName: 'Booking',
    icon: CalendarCheck,
    tagline: 'Verifies real calendar slots before confirming',
    desc: 'Queries live availability across Google Calendar, Microsoft 365, Cal.com, and Calendly, proposes open times, and dispatches invites.',
    triggers: ['“Interested” or “Send times” intent', 'Reschedule request'],
    output: 'Verified calendar event + no-show reminder workflow',
  },
  {
    id: 'support',
    name: 'Customer Support Agent',
    shortName: 'Support Triage',
    icon: Headphones,
    tagline: 'Separates support tickets from net-new sales',
    desc: 'Recognizes existing customer questions, answers routine queries from help docs, and escalates sensitive issues to human teams.',
    triggers: ['Existing customer domain', 'Billing or technical issue'],
    output: 'Resolved ticket or Slack escalation to human owner',
  },
  {
    id: 'research',
    name: 'Lead Research Agent',
    shortName: 'Research',
    icon: FileSearch,
    tagline: 'Enriches every contact with company & role context',
    desc: 'Extracts company size, role, tools mentioned, and buying signals directly from email signatures and conversation context.',
    triggers: ['New unknown sender', 'Forwarded referral thread'],
    output: 'Enriched CRM contact card & personalized context',
  },
  {
    id: 'classify',
    name: 'Email Classification Agent',
    shortName: 'Classifier',
    icon: Tag,
    tagline: 'Labels every reply across 11 structured intents',
    desc: 'Instantly routes Interested, Out-of-Office, Referral, Wrong Person, Pricing Request, and Unsubscribe replies to the right workflow.',
    triggers: ['Every inbound message across all channels'],
    output: 'Structured JSON intent label + automated routing',
  },
];

export function AgentsShowcaseSection() {
  const [selectedId, setSelectedId] = useState(AI_AGENTS[0].id);
  const current = AI_AGENTS.find((a) => a.id === selectedId) ?? AI_AGENTS[0];
  const ActiveIcon = current.icon;

  return (
    <section className="border-t border-[#E5E7EB] bg-[#F8F9FB]">
      <div className="max-w-6xl mx-auto px-6 py-20">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
              7 Specialized AI Sales Agents
            </p>
            <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
              A purpose-built AI workforce — not a generic chatbot
            </h2>
          </div>
          <Link
            to="/ai-agents"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2EB34D] hover:text-[#269641]"
          >
            Explore all 7 agents <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* Agent selector pills */}
        <div className="flex flex-wrap gap-2 mb-6">
          {AI_AGENTS.map((agent) => {
            const Icon = agent.icon;
            const active = agent.id === current.id;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => setSelectedId(agent.id)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold border transition-all',
                  active
                    ? 'bg-[#171717] text-white border-[#171717] shadow-sm'
                    : 'bg-white text-[#374151] border-[#E2E8F0] hover:border-[#39C95A] hover:text-[#171717]'
                )}
              >
                <Icon
                  className={cn('h-3.5 w-3.5', active ? 'text-[#39C95A]' : 'text-[#2EB34D]')}
                />
                {agent.shortName}
              </button>
            );
          })}
        </div>

        {/* Selected agent detail card */}
        <Card className="p-6 sm:p-8 bg-white border-[#E2E8F0] shadow-[0_12px_36px_-12px_rgba(15,23,42,0.08)]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="inline-flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-xl bg-[#EFFAF1] border border-[#C8EED0] flex items-center justify-center text-[#2EB34D]">
                  <ActiveIcon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-lg font-display font-bold text-[#171717]">{current.name}</h3>
                  <p className="text-xs font-medium text-[#2EB34D]">{current.tagline}</p>
                </div>
              </div>
              <p className="text-sm text-[#4B5563] leading-relaxed">{current.desc}</p>
              <div className="pt-2">
                <SignUpLink
                  icon={<ArrowRight className="h-3.5 w-3.5" />}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#2EB34D] hover:bg-[#269641] text-white text-xs font-semibold transition-colors"
                >
                  Deploy {current.shortName} Agent
                </SignUpLink>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-5 space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mb-2">
                  Triggers On
                </p>
                <ul className="space-y-1.5">
                  {current.triggers.map((t) => (
                    <li key={t} className="flex items-center gap-2 text-xs text-[#171717]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#39C95A]" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pt-3 border-t border-[#E2E8F0]">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mb-1.5">
                  Verified Output
                </p>
                <div className="inline-flex items-center gap-2 rounded-lg bg-[#EFFAF1] border border-[#C8EED0] px-3 py-2 text-xs font-medium text-[#171717] w-full">
                  <ShieldCheck className="h-4 w-4 text-[#2EB34D] shrink-0" />
                  <span>{current.output}</span>
                </div>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Transparent Pricing Preview with Monthly / Annual Toggle                */
/* -------------------------------------------------------------------------- */

const PRICING_PLANS = [
  {
    name: 'Starter',
    monthly: 49,
    annual: 39,
    desc: 'For solo founders and early sales teams.',
    features: [
      '1 Workspace',
      '2 AI Agents',
      '1,000 AI Credits / mo',
      'Unified Inbox',
      'Basic Analytics',
    ],
  },
  {
    name: 'Growth',
    monthly: 149,
    annual: 119,
    popular: true,
    desc: 'For scaling revenue teams needing automation.',
    features: [
      '5 Workspaces',
      '10 AI Agents',
      '10,000 AI Credits / mo',
      'Visual Workflow Builder',
      'Multi-Channel Integrations',
    ],
  },
  {
    name: 'Agency',
    monthly: 399,
    annual: 319,
    desc: 'For agencies managing multiple client accounts.',
    features: [
      '25 Client Workspaces',
      '50 AI Agents',
      '50,000 AI Credits / mo',
      'White-Label Options',
      'Client Usage Controls',
    ],
  },
  {
    name: 'Enterprise',
    monthly: null,
    annual: null,
    desc: 'Custom limits, dedicated SLAs, and security.',
    features: [
      'Unlimited Workspaces',
      'Custom AI Agent Limits',
      'Custom Credit Pools',
      'Priority Support',
      'Custom Integrations',
    ],
  },
];

export function LandingPricingSection() {
  const [annual, setAnnual] = useState(true);

  return (
    <section className="max-w-6xl mx-auto px-6 py-20">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
            Transparent SaaS Pricing
          </p>
          <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2">
            Scale your AI sales team predictably
          </h2>
          <p className="text-sm text-[#4B5563] mt-2">
            Start with one workspace and scale to dozens of isolated client environments.
          </p>
        </div>

        {/* Billing cycle toggle */}
        <div className="inline-flex items-center p-1 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] self-start">
          <button
            type="button"
            onClick={() => setAnnual(false)}
            className={cn(
              'px-4 py-1.5 rounded-full text-xs font-semibold transition-all',
              !annual ? 'bg-white text-[#171717] shadow-sm' : 'text-[#64748B]'
            )}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setAnnual(true)}
            className={cn(
              'px-4 py-1.5 rounded-full text-xs font-semibold transition-all inline-flex items-center gap-1.5',
              annual ? 'bg-white text-[#171717] shadow-sm' : 'text-[#64748B]'
            )}
          >
            Annual
            <span className="rounded-full bg-[#EFFAF1] text-[#2EB34D] px-2 py-0.5 text-[10px] font-bold">
              -20%
            </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {PRICING_PLANS.map((plan) => {
          const price = annual ? plan.annual : plan.monthly;
          const planButton = cn(
            'mt-7 inline-flex items-center justify-center gap-1.5 h-10 rounded-xl text-xs font-semibold transition-colors',
            plan.popular
              ? 'bg-[#39C95A] hover:bg-[#2EB34D] text-white'
              : 'bg-[#F8FAFC] hover:bg-[#171717] hover:text-white text-[#171717] border border-[#E2E8F0]'
          );
          return (
            <div
              key={plan.name}
              className={cn(
                'rounded-2xl p-6 flex flex-col justify-between border transition-all',
                plan.popular
                  ? 'bg-[#171717] text-white border-[#2EB34D] shadow-[0_20px_50px_-14px_rgba(23,23,23,0.35)]'
                  : 'bg-white text-[#171717] border-[#E2E8F0] hover:border-[#CBD5E1]'
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-display font-bold">{plan.name}</h3>
                  {plan.popular && (
                    <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      Most Popular
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-baseline gap-1 tabular-nums">
                  <span className="text-3xl font-display font-bold">
                    {price !== null ? `$${price}` : 'Custom'}
                  </span>
                  {price !== null && (
                    <span
                      className={cn(
                        'text-xs',
                        plan.popular ? 'text-emerald-100/65' : 'text-[#64748B]'
                      )}
                    >
                      /mo
                    </span>
                  )}
                </div>

                <p
                  className={cn(
                    'text-xs mt-2 leading-relaxed',
                    plan.popular ? 'text-emerald-100/75' : 'text-[#64748B]'
                  )}
                >
                  {plan.desc}
                </p>

                <ul className="mt-6 space-y-2.5 text-xs">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-center gap-2">
                      <Check
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          plan.popular ? 'text-emerald-400' : 'text-[#2EB34D]'
                        )}
                      />
                      <span className={plan.popular ? 'text-white/90' : 'text-[#374151]'}>
                        {f}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {price !== null ? (
                <SignUpLink
                  icon={<ArrowRight className="h-3.5 w-3.5" />}
                  className={planButton}
                />
              ) : (
                <Link to="/contact" className={planButton}>
                  Contact sales <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Interactive FAQ Accordion                                               */
/* -------------------------------------------------------------------------- */

const FAQS = [
  {
    q: 'How does Neqtra AI prevent hallucinated pricing or false promises?',
    a: 'Every agent is strictly grounded in your tenant-isolated RAG Knowledge Base (PDFs, DOCX, URLs, and approved FAQs). Responses undergo structured JSON validation and confidence checks — if a prospect asks something outside your approved knowledge, the agent routes it to your Approval Queue instead of guessing.',
  },
  {
    q: 'Can we review replies before Neqtra AI sends them?',
    a: 'Yes. Each agent can be configured in Suggest Only (drafts inside the inbox), Approval Required (1-click approve/edit in-app or via Slack), or Autonomous mode with daily send caps and keyword escalation rules.',
  },
  {
    q: 'Which email and outbound tools are supported?',
    a: 'Neqtra AI integrates natively with Gmail / Google Workspace, Microsoft Outlook / 365, SMTP / IMAP, Smartlead, Instantly, and Lemlist — plus HubSpot, Salesforce, Pipedrive, Slack, WhatsApp Business, and n8n webhooks.',
  },
  {
    q: 'How does multi-tenant isolation work for lead gen agencies?',
    a: 'Every client workspace has strictly isolated database records, knowledge bases, encrypted OAuth/API credentials (AES-256-GCM), agent configurations, and usage credit limits with role-based access control.',
  },
  {
    q: 'Which AI models can we use?',
    a: 'You can run OpenAI, Google Gemini, Anthropic Claude, or self-hosted Ollama models — configurable per workspace or agent.',
  },
];

export function LandingFaqSection() {
  return (
    <section className="border-t border-[#E5E7EB] bg-[#F8F9FB]">
      <CenteredFaq
        eyebrow="FAQ"
        title="Common questions from sales teams & agencies"
        subtitle="Everything you need to know about grounding, approvals, multi-tenant isolation, and integrations."
        items={FAQS.map((item) => ({ question: item.q, answer: item.a }))}
        contact={{ label: 'Contact support', href: '/contact' }}
      />
    </section>
  );
}
