import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useInView, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarCheck,
  Check,
  FileSearch,
  Headphones,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
} from 'lucide-react';
import { EASE } from './motion';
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

const STEP_SECONDS = 6;

export function InteractivePipelineSection() {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const inView = useInView(stage, { amount: 0.4 });
  const reduce = useReducedMotion();
  const active = WORKFLOW_STEPS[index];
  // Walks through the steps by itself, until the visitor picks one
  const playing = inView && !picked && !reduce;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % WORKFLOW_STEPS.length), STEP_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [playing, index]);

  const pick = (i: number) => {
    setIndex(i);
    setPicked(true);
  };

  return (
    <section className="max-w-6xl mx-auto px-6 py-24 lg:py-32">
      <div className="max-w-3xl">
        <p className="eyebrow">How It Works</p>
        <h2 className="site-title mt-4">From cold reply to booked meeting in under two minutes</h2>
        <p className="site-lead mt-5">
          Click through each stage of the Neqtra AI intelligence pipeline to see how replies are
          triaged, grounded, approved, and converted.
        </p>
      </div>

      <div ref={stage} className="mt-14 grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16 lg:items-center">
        <ol className="border-b border-line">
          {WORKFLOW_STEPS.map((item, i) => {
            const isActive = i === index;
            return (
              <li key={item.id} className="relative border-t border-line">
                {isActive && (
                  <span
                    key={playing ? 'play' : 'still'}
                    aria-hidden="true"
                    className={cn('absolute inset-x-0 -top-px h-px bg-leaf-500', playing && 'step-fill')}
                    style={{ animationDuration: `${STEP_SECONDS}s` }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => pick(i)}
                  aria-pressed={isActive}
                  className="group flex w-full items-start gap-5 py-6 text-left"
                >
                  <span
                    className={cn(
                      'font-display text-lg tabular-nums transition-colors',
                      isActive ? 'text-leaf-600' : 'text-ink4'
                    )}
                  >
                    {item.step}
                  </span>
                  <span>
                    <h3
                      className={cn(
                        'font-display text-xl font-medium transition-colors group-hover:text-ink',
                        isActive ? 'text-ink' : 'text-ink3'
                      )}
                    >
                      {item.title}
                    </h3>
                    <span className={cn('mt-2 block leading-relaxed transition-colors', isActive ? 'text-ink2' : 'text-ink4')}>
                      {item.desc}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="panel panel-live p-6 sm:p-8 lg:min-h-[27rem] flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line pb-5 text-sm">
            <span className="flex items-center gap-2.5 font-medium text-leaf-600">
              <Sparkles className="h-4 w-4" />
              {active.badge}
            </span>
            <span className="text-ink3 tabular-nums">STEP {active.step} / 04</span>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={active.id}
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: -20 }}
              transition={{ duration: 0.32, ease: EASE }}
              className="flex flex-1 flex-col pt-7"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h4 className="font-display text-2xl font-medium text-ink">{active.previewTitle}</h4>
                  <p className="mt-1.5 text-sm text-ink3">{active.previewMeta}</p>
                </div>
                <img src="/neqtra-mark.png" alt="" className="h-7 w-auto shrink-0 object-contain" />
              </div>
              <p className="mt-6 flex-1 rounded-2xl rounded-tl-md bg-well2 p-5 text-[1.0625rem] leading-relaxed text-ink">
                {active.previewBody}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-6 text-sm">
                <span className="text-ink3">{active.previewFooterLeft}</span>
                <span className="flex items-center gap-2 font-medium text-leaf-600">
                  <Check className="h-4 w-4" />
                  {active.previewFooterRight}
                </span>
              </div>
            </motion.div>
          </AnimatePresence>

          <div className="mt-7 grid grid-cols-4 gap-2">
            {WORKFLOW_STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => pick(i)}
                aria-label={`View step ${s.step}: ${s.title}`}
                className="group py-2"
              >
                <span
                  className={cn(
                    'block h-1 rounded-full transition-colors',
                    i <= index ? 'bg-leaf-500' : 'bg-well3 group-hover:bg-ink4'
                  )}
                />
              </button>
            ))}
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
  const reduce = useReducedMotion();
  const current = AI_AGENTS.find((a) => a.id === selectedId) ?? AI_AGENTS[0];
  const ActiveIcon = current.icon;

  return (
    <section className="border-t border-line bg-well">
      <div className="max-w-6xl mx-auto px-6 py-24 lg:py-32">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-3xl">
            <p className="eyebrow">7 Specialized AI Sales Agents</p>
            <h2 className="site-title mt-4">A purpose-built AI workforce — not a generic chatbot</h2>
          </div>
          <Link to="/ai-agents" className="btn-line shrink-0 self-start md:self-auto">
            Explore all 7 agents <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-14 grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-2 lg:mx-0 lg:flex-col lg:overflow-visible lg:p-0">
            {AI_AGENTS.map((agent) => {
              const Icon = agent.icon;
              const active = agent.id === current.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => setSelectedId(agent.id)}
                  aria-pressed={active}
                  className={cn(
                    'relative flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 font-medium transition-colors lg:flex-1',
                    active ? 'text-white' : 'text-ink3 hover:text-ink'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="agent-pick"
                      className="absolute inset-0 rounded-xl bg-strong"
                      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }}
                    />
                  )}
                  <Icon className="relative h-[1.125rem] w-[1.125rem]" />
                  <span className="relative">{agent.shortName}</span>
                </button>
              );
            })}
          </div>

          <div className="panel panel-live overflow-hidden p-6 sm:p-10">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current.id}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28, ease: EASE }}
                className="grid h-full gap-10 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]"
              >
                <div className="flex flex-col items-start">
                  <span className="grid h-14 w-14 place-items-center rounded-2xl border border-line2 bg-well2 text-leaf-500">
                    <ActiveIcon className="h-6 w-6" />
                  </span>
                  <h3 className="mt-6 font-display text-3xl font-medium text-ink">{current.name}</h3>
                  <p className="mt-2 font-medium text-leaf-600">{current.tagline}</p>
                  <p className="mb-8 mt-4 leading-relaxed text-ink2">{current.desc}</p>
                  <SignUpLink icon={<ArrowRight className="h-4 w-4" />} className="btn-go mt-auto">
                    Deploy {current.shortName} Agent
                  </SignUpLink>
                </div>

                <div className="flex flex-col">
                  <p className="text-sm text-ink3">Triggers On</p>
                  <ul className="mt-3 space-y-2">
                    {current.triggers.map((t) => (
                      <li key={t} className="rounded-xl border border-line bg-well2 px-4 py-3 text-ink">
                        {t}
                      </li>
                    ))}
                  </ul>
                  <span aria-hidden="true" className="ml-7 block h-9 w-px border-l border-dashed border-leaf-500" />
                  <div className="rounded-xl border border-leaf-600 bg-leaf-50 px-4 py-4">
                    <p className="text-sm text-ink3">Verified Output</p>
                    <p className="mt-1.5 flex items-start gap-2.5 font-medium text-ink">
                      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-leaf-600" />
                      {current.output}
                    </p>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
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
  const reduce = useReducedMotion();

  return (
    <section className="max-w-6xl mx-auto px-6 py-24 lg:py-32">
      <div className="flex flex-col justify-between gap-8 md:flex-row md:items-end">
        <div className="max-w-3xl">
          <p className="eyebrow">Transparent SaaS Pricing</p>
          <h2 className="site-title mt-4">Scale your AI sales team predictably</h2>
          <p className="site-lead mt-5">
            Start with one workspace and scale to dozens of isolated client environments.
          </p>
        </div>

        <div className="inline-flex items-center self-start rounded-full border border-line2 bg-surface p-1 md:self-auto">
          {[false, true].map((yearly) => (
            <button
              key={String(yearly)}
              type="button"
              onClick={() => setAnnual(yearly)}
              aria-pressed={annual === yearly}
              className={cn(
                'relative rounded-full px-5 py-2.5 text-sm font-medium transition-colors',
                annual === yearly ? 'text-white' : 'text-ink3 hover:text-ink'
              )}
            >
              {annual === yearly && (
                <motion.span
                  layoutId="billing-pick"
                  className="absolute inset-0 rounded-full bg-strong"
                  transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }}
                />
              )}
              <span className="relative">{yearly ? 'Annual -20%' : 'Monthly'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {PRICING_PLANS.map((plan) => {
          const price = annual ? plan.annual : plan.monthly;
          const planButton = cn(plan.popular ? 'btn-go' : 'btn-line', 'mt-9 w-full');
          return (
            <div key={plan.name} className={cn('panel flex flex-col p-7', plan.popular && 'panel-live')}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-ink">{plan.name}</h3>
                {plan.popular && <span className="text-sm font-medium text-leaf-600">Most Popular</span>}
              </div>
              <p className="mt-6 flex items-baseline gap-1.5 overflow-hidden tabular-nums">
                <motion.span
                  key={String(price)}
                  initial={reduce ? false : { y: '60%', opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.4, ease: EASE }}
                  className="font-display text-[2.75rem] font-medium leading-none tracking-tight text-ink"
                >
                  {price !== null ? `$${price}` : 'Custom'}
                </motion.span>
                {price !== null && <span className="text-ink3">/mo</span>}
              </p>
              <p className="mt-4 text-sm leading-relaxed text-ink3">{plan.desc}</p>
              <ul className="mt-7 flex-1 space-y-3 text-[0.9375rem] text-ink2">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-leaf-500" />
                    {f}
                  </li>
                ))}
              </ul>
              {price !== null ? (
                <SignUpLink icon={<ArrowRight className="h-4 w-4" />} className={planButton} />
              ) : (
                <Link to="/contact" className={planButton}>
                  Contact sales <ArrowRight className="h-4 w-4" />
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
    <section className="border-t border-line">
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
