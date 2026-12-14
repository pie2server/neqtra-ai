import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  CalendarCheck,
  Inbox,
  ShieldCheck,
  Sparkles,
  Workflow,
  CheckCircle2,
  ChevronDown,
  Zap,
  Clock,
  Layers,
} from 'lucide-react';
import { Card } from '../../components/ui/Primitives';
import { ProviderIcon } from '../../components/ui/ProviderIcon';
import { DEFAULT_WEBSITE_HOME_PAGE } from '@neqtra/types';
import { usePublicWebsiteConfig } from '../../hooks/useExperienceConfig';
import { PublicSectionRenderer } from '../../components/cms/PublicSectionRenderer';

const WHAT_IS_ITEMS = [
  {
    icon: Inbox,
    title: 'Unified Multi-Channel Inbox',
    desc: 'Every reply from Smartlead, Instantly, Email Bison, PlusVibe, Lemlist, HeyReach, Expandi, Gmail, and Outlook in one queue.',
  },
  {
    icon: Bot,
    title: 'Inbox Agents (<5 min)',
    desc: 'Two-stage AI (Understanding + Drafting) classifies every reply, grounds answers in your knowledge base, and drafts in your voice.',
  },
  {
    icon: CalendarCheck,
    title: 'Verified Calendar Booking',
    desc: 'Checks live availability across Google Calendar, Outlook, Calendly, and Cal.com to propose real slots or distribute round-robin.',
  },
  {
    icon: ShieldCheck,
    title: 'Approvals & Guardrails',
    desc: 'Run in Suggest Only, Approval Required (app or Slack), or per-category Auto-send with always-held safety locks.',
  },
];

const HOW_STEPS = [
  {
    id: 'connect',
    step: '1. Connect',
    title: 'Connect your outbound sequencers, mailboxes & calendars',
    desc: 'Link Smartlead, Instantly, Email Bison, HeyReach, Gmail, or Outlook plus Google/Outlook Calendar in under two minutes.',
    bullets: [
      'Webhook + API reply ingestion preserves full email & LinkedIn threads',
      'Client workspaces isolate each brand, mailbox, and knowledge base',
      'Out-of-office and automated bounce loops are filtered out automatically',
    ],
  },
  {
    id: 'teach',
    step: '2. Teach',
    title: 'Auto-fill company context & test in the Playground',
    desc: 'Paste your company URL, case studies, FAQ, and tone rules. Every agent learns from your redrafts and standing instructions.',
    bullets: [
      '10 sales styles + separate Email & LinkedIn writing rules',
      'Trigger keywords & human-takeover stop domains per agent',
      'Free dry-run Playground lets you test replies before sending a single email',
    ],
  },
  {
    id: 'book',
    step: '3. Book',
    title: 'Approve or auto-send replies that book meetings',
    desc: 'Interested prospects receive grounded answers with live calendar slots. No-shows and quiet threads are followed up automatically.',
    bullets: [
      'Per-category approval rules (Auto-send vs Needs approval)',
      'Visual DAG workflows handle referrals, Slack escalations & CRM pushes',
      'Real-time attribution across leads, meetings, and pipeline value',
    ],
  },
];

const INTEGRATION_TILES = [
  { key: 'smartlead', name: 'Smartlead' },
  { key: 'instantly', name: 'Instantly' },
  { key: 'emailbison', name: 'Email Bison' },
  { key: 'plusvibe', name: 'PlusVibe' },
  { key: 'lemlist', name: 'Lemlist' },
  { key: 'gmail', name: 'Gmail' },
  { key: 'outlook', name: 'Outlook' },
  { key: 'smtp', name: 'SMTP / IMAP' },
  { key: 'heyreach', name: 'HeyReach' },
  { key: 'expandi', name: 'Expandi' },
  { key: 'aimfox', name: 'Aimfox' },
  { key: 'getsales', name: 'GetSales.io' },
  { key: 'googlecalendar', name: 'Google Calendar' },
  { key: 'calendly', name: 'Calendly' },
  { key: 'calcom', name: 'Cal.com' },
  { key: 'hubspot', name: 'HubSpot' },
  { key: 'gohighlevel', name: 'GoHighLevel' },
  { key: 'close', name: 'Close' },
  { key: 'attio', name: 'Attio' },
  { key: 'pipedrive', name: 'Pipedrive' },
  { key: 'slack', name: 'Slack' },
  { key: 'firecrawl', name: 'Firecrawl' },
  { key: 'n8n', name: 'n8n / Webhooks' },
];

const FAQS = [
  {
    q: 'How is Neqtra AI different from my email sequencer?',
    a: 'Sequencers like Smartlead and Instantly send outbound campaigns. Neqtra AI is the reply infrastructure after the reply lands — classifying intent, drafting grounded replies, negotiating calendar times, and syncing your CRM.',
  },
  {
    q: 'Will the AI ever send a reply without my permission?',
    a: 'Only if you enable Auto-send for specific categories. By default, agents run in Approval Required mode and hold sensitive replies (pricing, legal, complaints, unsubscribes) for human review.',
  },
  {
    q: 'How are credits counted?',
    a: 'Classifying an incoming reply uses 0.5 credits, drafting a reply uses 1 credit, and out-of-office/auto-replies or calendar invites use 0 credits. Playground test drafts are always free.',
  },
  {
    q: 'Can agencies manage multiple clients cleanly?',
    a: 'Yes. Every client gets an isolated Workspace with its own agents, knowledge base, mailboxes, calendar links, Slack channel, and webhooks — switchable from Master View.',
  },
  {
    q: 'Which AI models are supported?',
    a: 'Neqtra AI routes across OpenAI, Google Gemini, Anthropic Claude, Ollama (local), and OpenAI-compatible endpoints, with encrypted BYOK provider keys and daily USD budget caps.',
  },
  {
    q: 'Does it integrate with Claude, Cursor, or Codex via MCP?',
    a: 'Yes. Use the REST API or MCP endpoint to triage pending approvals, redraft replies, inspect threads, and manage workflows directly from your AI coding assistant.',
  },
];

export function HomePage() {
  const { config } = usePublicWebsiteConfig();
  const [activeHowStep, setActiveHowStep] = useState(0);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const currentHow = HOW_STEPS[activeHowStep] ?? HOW_STEPS[0];

  const hasPublishedStudioHome =
    Boolean(config.pages.home) &&
    JSON.stringify(config.pages.home) !== JSON.stringify(DEFAULT_WEBSITE_HOME_PAGE);

  if (hasPublishedStudioHome) {
    return (
      <div className="bg-white text-[#141414]">
        <PublicSectionRenderer page={config.pages.home} brandTokens={config.brandTokens} />
      </div>
    );
  }

  return (
    <div className="bg-white text-[#141414]">
      {/* Hero */}
      <section className="border-b border-[#E0E0E0] bg-gradient-to-b from-[#FCFCFC] to-white">
        <div className="max-w-6xl w-full mx-auto px-6 pt-12 pb-12 lg:pt-16 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
            <div className="lg:col-span-6">
              <div className="eyebrow-pill mb-6">
                <span className="h-2 w-2 rounded-full bg-[#26D968]" />
                50 free credits · no credit card required
              </div>

              <h1
                aria-label="Your AI Sales Team. Always On."
                className="font-marketing text-4xl sm:text-5xl md:text-6xl lg:text-[64px] font-bold tracking-tighter text-[#141414] leading-[1.03]"
              >
                Your AI Sales Team.
                <br />
                Always{' '}
                <span className="inline-flex items-baseline text-[#17823E]">
                  <span className="sr-only">O</span>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    className="inline-block h-[0.74em] w-[0.74em] translate-y-[0.04em] mr-[0.02em]"
                  >
                    <path d="M12 2.75V11.25" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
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

              <p className="mt-5 text-base sm:text-lg text-[#666666] leading-relaxed max-w-xl">
                Your sequencers send. Neqtra AI handles every reply — classifying intent, drafting
                grounded responses in under 5 minutes, and booking qualified meetings on your calendar.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  to="/register"
                  className="uf-btn-primary inline-flex items-center gap-2 h-12 px-6 text-sm"
                >
                  <Zap className="h-4 w-4 text-[#26D968]" />
                  Deploy your first AI agent <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/demo"
                  className="uf-btn-secondary inline-flex items-center gap-2 h-12 px-6 text-sm"
                >
                  Book a demo
                </Link>
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#666666]">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#17823E]" /> Strict tenant isolation
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#17823E]" /> OpenAI, Gemini, Anthropic &amp; Ollama
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#17823E]" /> Zero hallucinated pricing
                </span>
              </div>
            </div>

            <div className="lg:col-span-6 flex items-center justify-center">
              <div className="relative w-full max-w-[580px] overflow-hidden rounded-3xl border border-[#E0E0E0] shadow-elevated bg-white">
                <img
                  src="/hero-sales-ai.jpg"
                  alt="Neqtra AI classifying an incoming prospect reply, drafting an approved response, and booking a meeting automatically"
                  className="w-full h-auto object-cover"
                />
              </div>
            </div>
          </div>

          {/* Bottom-of-fold Provider Trust Strip */}
          <div className="mt-14 pt-8 border-t border-[#E5E5E5]">
            <p className="text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-[#666666] mb-5">
              Reply infrastructure for every outbound tool you already send from
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-7 gap-y-3">
              {[
                { key: 'smartlead', name: 'Smartlead' },
                { key: 'instantly', name: 'Instantly' },
                { key: 'emailbison', name: 'Email Bison' },
                { key: 'plusvibe', name: 'PlusVibe' },
                { key: 'lemlist', name: 'Lemlist' },
                { key: 'heyreach', name: 'HeyReach' },
                { key: 'expandi', name: 'Expandi' },
                { key: 'gmail', name: 'Gmail' },
                { key: 'outlook', name: 'Outlook' },
              ].map((tool) => (
                <div
                  key={tool.key}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-[#4B5563]"
                >
                  <ProviderIcon provider={tool.key} size={18} />
                  <span>{tool.name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* What is Neqtra AI */}
      <section className="max-w-6xl mx-auto px-6 py-20">
        <div className="max-w-2xl mb-12">
          <span className="eyebrow-pill mb-3">What is Neqtra AI?</span>
          <h2 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414] leading-none">
            Everything between a reply and a booked meeting
          </h2>
          <p className="text-base text-[#666666] mt-4 leading-relaxed">
            Built for outbound agencies and B2B revenue teams. Every thread, intent label, AI
            draft, and meeting booking backed by real PostgreSQL records and verified integrations.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {WHAT_IS_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="p-6 rounded-2xl bg-[#FCFCFC]">
                <div className="h-10 w-10 rounded-xl bg-white border border-[#E0E0E0] flex items-center justify-center text-[#141414] mb-4">
                  <Icon className="h-4 w-4" />
                </div>
                <h3 className="text-base font-bold text-[#141414]">{item.title}</h3>
                <p className="text-sm text-[#666666] mt-2 leading-relaxed">{item.desc}</p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Interactive 3-Step "How does Neqtra AI work?" */}
      <section className="border-y border-[#E0E0E0] bg-[#FCFCFC]">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-10">
            <span className="eyebrow-pill mb-3">How it works</span>
            <h2 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414] leading-none">
              Live in five minutes
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-3">
              {HOW_STEPS.map((st, idx) => {
                const active = activeHowStep === idx;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setActiveHowStep(idx)}
                    className={`w-full text-left p-5 rounded-2xl border transition-all ${
                      active
                        ? 'bg-white border-[#141414] shadow-card'
                        : 'bg-white/60 border-[#E0E0E0] hover:bg-white'
                    }`}
                  >
                    <p className="text-xs font-mono font-semibold text-[#17823E]">{st.step}</p>
                    <h3 className="text-base font-bold text-[#141414] mt-1">{st.title}</h3>
                    <p className="text-xs text-[#666666] mt-1.5 leading-relaxed">{st.desc}</p>
                  </button>
                );
              })}
            </div>

            <Card className="lg:col-span-7 p-8 rounded-2xl bg-white space-y-5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#17823E] bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                <Sparkles className="h-3.5 w-3.5" /> {currentHow.step}
              </div>
              <h3 className="text-2xl font-bold text-[#141414]">{currentHow.title}</h3>
              <p className="text-sm text-[#666666] leading-relaxed">{currentHow.desc}</p>
              <ul className="space-y-3 pt-2">
                {currentHow.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2.5 text-sm text-[#141414]">
                    <CheckCircle2 className="h-4 w-4 text-[#17823E] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-4">
                <Link
                  to="/register"
                  className="uf-btn-primary inline-flex items-center gap-2 h-10 px-5 text-xs"
                >
                  Start free workspace <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* Feature Deep-Dives + Execution Modes */}
      <section className="max-w-6xl mx-auto px-6 py-20 space-y-12">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              icon: Clock,
              eyebrow: 'Speed to Lead',
              title: 'Respond in under 5 minutes, 24/7',
              desc: 'Responding within 5 minutes increases conversion dramatically. Inbox agents triage, classify, and draft around the clock — or respect working hours.',
            },
            {
              icon: Layers,
              eyebrow: 'Agency Multi-Tenancy',
              title: 'Isolated workspaces per client',
              desc: 'Each client workspace has its own agents, knowledge base, mailboxes, round-robin calendars, Slack alerts, and webhooks — managed from Master View.',
            },
            {
              icon: Workflow,
              eyebrow: 'Visual Workflows',
              title: 'No-shows, referrals & CRM sync',
              desc: 'Trigger multi-branch DAG automations on reply categories, no-shows, or cancellations without juggling external Zapier glue.',
            },
          ].map((block) => {
            const Icon = block.icon;
            return (
              <Card key={block.title} className="p-6 rounded-2xl">
                <div className="h-9 w-9 rounded-lg bg-[#F5F5F5] flex items-center justify-center text-[#141414] mb-4">
                  <Icon className="h-4 w-4" />
                </div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#17823E]">
                  {block.eyebrow}
                </p>
                <h3 className="text-lg font-bold text-[#141414] mt-1">{block.title}</h3>
                <p className="text-sm text-[#666666] mt-2 leading-relaxed">{block.desc}</p>
              </Card>
            );
          })}
        </div>

        {/* Execution Modes */}
        <div>
          <div className="max-w-2xl mb-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#17823E]">
              Control &amp; Governance
            </p>
            <h2 className="font-marketing text-2xl md:text-4xl font-bold tracking-tighter text-[#141414] mt-2">
              Three execution modes, configured per agent
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                mode: 'Mode 1',
                title: 'Suggest Only',
                desc: 'AI classifies intent and surfaces drafts inside Unified Inbox. Your reps review and send manually.',
              },
              {
                mode: 'Mode 2',
                title: 'Approval Required',
                desc: 'AI queues ready-to-send replies in Approval Center, email, or Slack. Nothing sends until approved.',
              },
              {
                mode: 'Mode 3',
                title: 'Autonomous',
                desc: 'Per-category Auto-send handles standard replies and calendar booking while escalation rules still hold edge cases.',
              },
            ].map((item) => (
              <Card key={item.title} className="p-6 rounded-2xl bg-[#FCFCFC]">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#666666]">
                  {item.mode}
                </span>
                <h3 className="text-lg font-bold text-[#141414] mt-1">{item.title}</h3>
                <p className="text-sm text-[#666666] mt-2 leading-relaxed">{item.desc}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 23-Tile Integration Ecosystem Grid */}
      <section className="border-t border-[#E0E0E0] bg-[#FCFCFC]">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
            <div className="max-w-2xl">
              <span className="eyebrow-pill mb-3">Integrations</span>
              <h2 className="font-marketing text-3xl md:text-4xl font-bold tracking-tighter text-[#141414]">
                Connects with your entire outbound stack
              </h2>
            </div>
            <Link
              to="/integrations"
              className="text-xs font-semibold text-[#141414] hover:text-[#17823E] inline-flex items-center gap-1"
            >
              View all integrations <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {INTEGRATION_TILES.map((tile) => (
              <Link
                key={tile.key}
                to="/integrations"
                className="rounded-xl border border-[#E0E0E0] bg-white px-3 py-3 flex items-center gap-2.5 hover:border-[#141414] transition-colors"
              >
                <ProviderIcon provider={tile.key} size={18} />
                <span className="text-xs font-medium text-[#141414] truncate">{tile.name}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ Accordion */}
      <section className="border-t border-[#E0E0E0] bg-white">
        <div className="max-w-3xl mx-auto px-6 py-20">
          <h2 className="font-marketing text-3xl font-bold tracking-tighter text-[#141414] text-center mb-10">
            Frequently asked questions
          </h2>
          <div className="divide-y divide-[#E0E0E0] border-y border-[#E0E0E0]">
            {FAQS.map((item, idx) => {
              const open = openFaq === idx;
              return (
                <div key={item.q} className="py-4">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : idx)}
                    aria-expanded={open}
                    className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-[#141414]"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 text-[#666666] shrink-0 transition-transform ${
                        open ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {open && (
                    <p className="text-sm text-[#666666] mt-2.5 leading-relaxed">{item.a}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="border-t border-[#E0E0E0] bg-[#141414] text-white">
        <div className="max-w-4xl mx-auto px-6 py-16 text-center space-y-5">
          <h2 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter">
            Turn every outbound reply into a booked meeting.
          </h2>
          <p className="text-sm text-zinc-300 max-w-xl mx-auto">
            Start with 50 free credits and deploy your first Inbox Agent in under 5 minutes.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/register"
              className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[#26D968] hover:bg-[#1fc75d] text-[#141414] text-sm font-bold transition-colors"
            >
              Start free <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/demo"
              className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-zinc-700 hover:bg-zinc-800 text-white text-sm font-semibold transition-colors"
            >
              Book a demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
