import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, ArrowRight, Terminal, Calendar, Mail, ShieldCheck, Sparkles, CheckCircle2 } from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { ProviderIcon } from '../../components/ui/ProviderIcon';
import { useToastStore } from '../../store/toast';
import { usePublicWebsiteConfig } from '../../hooks/useExperienceConfig';
import { PublicSectionRenderer } from '../../components/cms/PublicSectionRenderer';

export function FeaturesPage() {
  const modules = [
    {
      title: 'Unified Multi-Channel Inbox',
      desc: 'Consolidate Smartlead, Instantly, Email Bison, PlusVibe, Lemlist, HeyReach, Gmail, and Outlook replies with SSE live updates.',
    },
    {
      title: 'Two-Stage Inbox Agents',
      desc: 'Understanding Agent (0.5 credits) classifies intent across 11+ categories; Drafting Agent (1 credit) writes grounded replies in <5 min.',
    },
    {
      title: 'Multi-Provider AI & BYOK',
      desc: 'Supports OpenAI, Google Gemini, Anthropic Claude, Ollama, and OpenAI-compatible endpoints with encrypted keys and daily budgets.',
    },
    {
      title: 'Lead CRM & 8-Stage Pipeline',
      desc: 'Track contacts, lead scores, custom fields, duplicate merges, and weighted deal value across customizable pipeline stages.',
    },
    {
      title: 'RAG Knowledge Base',
      desc: 'Website auto-extraction, case studies, PDFs, videos, playbooks, and Q&A FAQs scoped strictly to each client workspace.',
    },
    {
      title: 'Visual Workflow Builder',
      desc: 'DAG node workflows for no-show recovery, meeting reminders, Slack escalations, delays, branching, and CRM updates.',
    },
    {
      title: 'Verified Calendar Booking',
      desc: 'Real-time Free/Busy availability, slot suggestions, and round-robin assignment across Google, Outlook, Calendly, and Cal.com.',
    },
    {
      title: 'MCP Server & External REST API',
      desc: 'Hosted MCP server and API-key-authenticated REST routes for Claude, Cursor, Codex, and custom partner automation.',
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-16 space-y-12">
      <div className="max-w-3xl">
        <span className="eyebrow-pill mb-3">Platform Capabilities</span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          Everything between a reply and a booked meeting
        </h1>
        <p className="text-base text-[#666666] mt-4 leading-relaxed">
          Neqtra AI unifies outbound reply triage, human-in-the-loop approvals, calendar booking,
          CRM pipelines, and client workspaces into one multi-tenant platform.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { stat: '< 5 min', label: 'AI reply drafting SLA' },
          { stat: '20+', label: 'Outbound, CRM & calendar tools' },
          { stat: 'Unlimited', label: 'Team seats & mailboxes' },
          { stat: 'Strict', label: 'Multi-tenant isolation' },
        ].map((item) => (
          <Card key={item.label} className="p-5 bg-[#FCFCFC]">
            <p className="kpi-serif text-3xl font-medium text-[#141414]">{item.stat}</p>
            <p className="text-xs text-[#666666] mt-1">{item.label}</p>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {modules.map((m) => (
          <Card key={m.title} className="p-6 flex items-start gap-3.5 rounded-2xl">
            <Check className="h-4 w-4 text-[#17823E] shrink-0 mt-1" />
            <div>
              <h3 className="text-base font-bold text-[#141414]">{m.title}</h3>
              <p className="text-sm text-[#666666] mt-1.5 leading-relaxed">{m.desc}</p>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function AgentsPublicPage() {
  const agents = [
    { name: 'Sales Reply Agent', desc: 'Drafts and sends contextual responses grounded in your approved knowledge base and playbook.' },
    { name: 'Lead Qualification Agent', desc: 'Scores inbound enquiries against custom criteria before drafting and updates CRM stages.' },
    { name: 'Smart Follow-up Agent', desc: 'Nudges quiet threads (1–10 configurable steps) and stops automatically on reply or opt-out.' },
    { name: 'Meeting Booking Agent', desc: 'Checks live calendar availability, suggests slots or booking links, and handles round-robin assignment.' },
    { name: 'Customer Support & Escalation Agent', desc: 'Triages existing customers and holds pricing, legal, or sensitive threads for human takeover.' },
    { name: 'Lead Research Agent', desc: 'Extracts company, role, and intent signals from incoming conversations and websites.' },
    { name: 'Email Classification Agent', desc: 'Categorizes every inbound reply into Positive, Follow-up, OOO, Not Interested, or Unsubscribe.' },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-16 space-y-10">
      <div className="max-w-2xl">
        <span className="eyebrow-pill mb-3">Inbox Agents</span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          Purpose-built AI inbox agents
        </h1>
        <p className="text-base text-[#666666] mt-3 leading-relaxed">
          Configure voice, trigger keywords, working hours, smart follow-ups, calendar slots, and
          per-category approval rules in a 6-step setup wizard.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {agents.map((a) => (
          <Card key={a.name} className="p-6 rounded-2xl">
            <h3 className="text-base font-bold text-[#141414]">{a.name}</h3>
            <p className="text-sm text-[#666666] mt-2 leading-relaxed">{a.desc}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function IntegrationsPublicPage() {
  const groups = [
    {
      title: 'Email Sequencers & Mailboxes',
      items: [
        { key: 'smartlead', name: 'Smartlead' },
        { key: 'instantly', name: 'Instantly' },
        { key: 'emailbison', name: 'Email Bison' },
        { key: 'plusvibe', name: 'PlusVibe' },
        { key: 'lemlist', name: 'Lemlist' },
        { key: 'gmail', name: 'Gmail / Google Workspace' },
        { key: 'outlook', name: 'Outlook / Microsoft 365' },
        { key: 'smtp', name: 'SMTP / IMAP' },
      ],
    },
    {
      title: 'LinkedIn Outreach',
      items: [
        { key: 'heyreach', name: 'HeyReach' },
        { key: 'expandi', name: 'Expandi' },
        { key: 'aimfox', name: 'Aimfox' },
        { key: 'getsales', name: 'GetSales.io' },
        { key: 'linkedin', name: 'LinkedIn Partner API' },
      ],
    },
    {
      title: 'Calendar & Scheduling',
      items: [
        { key: 'googlecalendar', name: 'Google Calendar' },
        { key: 'outlook', name: 'Outlook Calendar' },
        { key: 'calendly', name: 'Calendly' },
        { key: 'calcom', name: 'Cal.com' },
      ],
    },
    {
      title: 'CRM, Enrichment & Automation',
      items: [
        { key: 'hubspot', name: 'HubSpot' },
        { key: 'gohighlevel', name: 'GoHighLevel' },
        { key: 'close', name: 'Close' },
        { key: 'attio', name: 'Attio' },
        { key: 'pipedrive', name: 'Pipedrive' },
        { key: 'salesforce', name: 'Salesforce' },
        { key: 'slack', name: 'Slack' },
        { key: 'firecrawl', name: 'Firecrawl' },
        { key: 'airscale', name: 'Airscale' },
        { key: 'n8n', name: 'n8n & Signed Webhooks' },
      ],
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-16 space-y-10">
      <div className="max-w-2xl">
        <span className="eyebrow-pill mb-3">Ecosystem</span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          Official, encrypted, health-monitored integrations
        </h1>
        <p className="text-base text-[#666666] mt-3 leading-relaxed">
          All integration credentials are encrypted server-side with AES-256-GCM. Connections are
          marked connected only after real authentication and verification succeed.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {groups.map((g) => (
          <Card key={g.title} className="p-6 rounded-2xl">
            <h3 className="text-sm font-bold text-[#141414] mb-4">{g.title}</h3>
            <div className="flex flex-wrap gap-2">
              {g.items.map((item) => (
                <span
                  key={item.name}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E0E0E0] bg-[#FCFCFC] px-3 py-1.5 text-xs font-medium text-[#141414]"
                >
                  <ProviderIcon provider={item.key} size={15} />
                  {item.name}
                </span>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface PublicPlanDTO {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  currency: string;
  maxUsers: number;
  maxWorkspaces: number;
  maxAgents: number;
  maxActiveWorkflows: number;
  monthlyExecutions: number;
  monthlyAiCredits: number;
  features?: Record<string, unknown>;
}

export function PricingPage() {
  const [planType, setPlanType] = useState<'credits' | 'infra'>('credits');
  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'annual'>('monthly');

  const plansQuery = useQuery({
    queryKey: ['public-plans'],
    queryFn: () => api.get<PublicPlanDTO[]>('/public/plans'),
    staleTime: 60_000,
  });

  const livePlans = plansQuery.data ?? [];

  const infraPlans = [
    {
      name: 'Dedicated Reply Infra (BYOK)',
      volume: 'High-volume multi-workspace routing',
      desc: 'Predictable infrastructure licensing for agencies running BYOK LLM keys at scale.',
      features: ['Custom reply volume SLA', 'Unlimited workspaces & agents', 'REST API, Webhooks & MCP Server', 'Custom CRM & sequencer adapters'],
    },
    {
      name: 'Managed Enterprise Cluster',
      popular: true,
      volume: 'Isolated Postgres, Redis & dedicated workers',
      desc: 'Dedicated single-tenant cloud cluster with custom rate limits and SLA.',
      features: ['Isolated DB & Redis persistence', 'Custom webhook concurrency', 'Dedicated onboarding & SLA', 'Priority security & compliance review'],
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-16 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-4">
        <span className="eyebrow-pill">Transparent Pricing</span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          Priced per reply. Measured in meetings.
        </h1>
        <p className="text-sm text-[#666666]">
          Unlimited seats and mailboxes on every plan. Start with 50 free credits — no card required.
        </p>

        {/* Plan Type & Billing Period Toggles */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <div className="inline-flex rounded-full border border-[#E0E0E0] bg-[#F5F5F5] p-1">
            <button
              type="button"
              onClick={() => setPlanType('credits')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                planType === 'credits' ? 'bg-[#141414] text-white' : 'text-[#666666]'
              }`}
            >
              Credit plans
            </button>
            <button
              type="button"
              onClick={() => setPlanType('infra')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                planType === 'infra' ? 'bg-[#141414] text-white' : 'text-[#666666]'
              }`}
            >
              Infra plans
            </button>
          </div>

          {planType === 'credits' && (
            <div className="inline-flex rounded-full border border-[#E0E0E0] bg-white p-1">
              <button
                type="button"
                onClick={() => setBillingPeriod('monthly')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium ${
                  billingPeriod === 'monthly' ? 'bg-[#F5F5F5] text-[#141414] font-semibold' : 'text-[#666666]'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingPeriod('annual')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium ${
                  billingPeriod === 'annual' ? 'bg-emerald-50 text-[#17823E] font-semibold' : 'text-[#666666]'
                }`}
              >
                Annual · save 20%
              </button>
            </div>
          )}
        </div>
      </div>

      {planType === 'credits' ? (
        plansQuery.isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-80 w-full rounded-2xl" />
            ))}
          </div>
        ) : plansQuery.isError || livePlans.length === 0 ? (
          <Card className="p-8 rounded-2xl text-center space-y-3">
            <p className="text-sm font-semibold text-[#141414]">Live plan catalog temporarily unavailable</p>
            <p className="text-xs text-[#666666]">
              Start a free workspace or check in-app billing for current plan limits and rates.
            </p>
            <Link to="/register" className="inline-block">
              <Button className="rounded-full">
                Start free <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {livePlans.map((p) => {
              const monthlyDollars = Math.round(p.monthlyPriceCents / 100);
              const annualMonthlyDollars = Math.round(p.yearlyPriceCents / 1200);
              const displayPrice = billingPeriod === 'annual' ? annualMonthlyDollars : monthlyDollars;
              const popular = p.code === 'growth' || p.code === 'agency';
              const featureList = [
                `${p.monthlyAiCredits.toLocaleString()} AI credits / month`,
                `${p.maxWorkspaces} ${p.maxWorkspaces === 1 ? 'Client Workspace' : 'Client Workspaces'}`,
                `${p.maxUsers} team seats · ${p.maxAgents} AI agents`,
                `${p.maxActiveWorkflows} active workflows`,
                p.features?.workflowBuilder ? 'Visual Workflow Builder' : 'Approval Workflows & Unified Inbox',
              ];
              return (
                <Card
                  key={p.id}
                  className={`p-6 rounded-2xl flex flex-col justify-between ${
                    popular ? 'border-[#141414] ring-1 ring-[#141414]' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-[#141414]">{p.name}</h3>
                      {popular && <Badge variant="success">Popular</Badge>}
                    </div>
                    <p className="kpi-serif text-4xl font-medium text-[#141414] mt-4">
                      ${displayPrice.toLocaleString()}
                      <span className="font-sans text-xs font-normal text-[#666666]"> /mo</span>
                    </p>
                    <p className="text-xs font-semibold text-[#17823E] mt-1">
                      {p.monthlyAiCredits.toLocaleString()} credits · {p.maxWorkspaces} ws
                    </p>
                    <p className="text-xs text-[#666666] mt-2">{p.description ?? 'SaaS subscription tier'}</p>
                    <ul className="mt-5 space-y-2.5 text-xs text-[#141414]">
                      {featureList.map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="h-3.5 w-3.5 text-[#17823E] shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Link to="/register" className="mt-7 block">
                    <Button variant={popular ? 'primary' : 'secondary'} className="w-full rounded-full">
                      Start free <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 max-w-4xl mx-auto">
          {infraPlans.map((p) => (
            <Card
              key={p.name}
              className={`p-6 rounded-2xl flex flex-col justify-between ${
                p.popular ? 'border-[#141414] ring-1 ring-[#141414]' : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#141414]">{p.name}</h3>
                  {p.popular && <Badge variant="success">Popular</Badge>}
                </div>
                <p className="kpi-serif text-3xl font-medium text-[#141414] mt-4">
                  Custom pricing
                </p>
                <p className="text-xs font-semibold text-[#17823E] mt-1">{p.volume}</p>
                <p className="text-xs text-[#666666] mt-2">{p.desc}</p>
                <ul className="mt-5 space-y-2.5 text-xs text-[#141414]">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="h-3.5 w-3.5 text-[#17823E] shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Link to="/demo" className="mt-7 block">
                <Button variant={p.popular ? 'primary' : 'secondary'} className="w-full rounded-full">
                  Book Infra Walkthrough <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </Card>
          ))}
        </div>
      )}

      {/* Credit Model Callout */}
      <Card className="p-6 rounded-2xl bg-[#FCFCFC] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div>
          <p className="font-bold text-[#141414]">Drafting Agent · 1 credit</p>
          <p className="text-[#666666] mt-1">1 credit per AI reply drafted using your company knowledge and calendar.</p>
        </div>
        <div>
          <p className="font-bold text-[#141414]">Understanding Agent · 0.5 credit</p>
          <p className="text-[#666666] mt-1">0.5 credit per inbound reply classification &amp; lead qualification check.</p>
        </div>
        <div>
          <p className="font-bold text-[#141414]">OOO, Calendar Invites &amp; Playground · 0 credits</p>
          <p className="text-[#666666] mt-1">Out-of-office filtering, auto-invites, and Playground test runs are never charged.</p>
        </div>
      </Card>
    </div>
  );
}

export function McpPublicPage() {
  return (
    <div className="max-w-5xl mx-auto px-6 py-16 space-y-10">
      <div className="max-w-2xl space-y-3">
        <span className="eyebrow-pill">
          <Terminal className="h-3.5 w-3.5 text-[#17823E]" /> Hosted MCP Server
        </span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          Build &amp; manage Inbox Agents from Claude, Cursor &amp; Codex
        </h1>
        <p className="text-base text-[#666666] leading-relaxed">
          Connect your AI assistant directly to Neqtra AI via Model Context Protocol (MCP) or the
          REST API using workspace-scoped API keys.
        </p>
      </div>

      <Card className="p-6 rounded-2xl bg-[#141414] text-white space-y-3">
        <p className="text-xs font-mono text-[#26D968]">MCP Server Endpoint (Streamable HTTP)</p>
        <pre className="text-xs font-mono overflow-x-auto text-zinc-200">{`{
  "mcpServers": {
    "neqtra": {
      "url": "https://api.ai.neqtra.com/api/mcp",
      "headers": {
        "X-API-Key": "nq_your_workspace_api_key"
      }
    }
  }
}`}</pre>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {[
          { title: 'Approve & Redraft Replies', desc: 'Triage pending approvals, edit proposed replies, or escalate threads straight from your terminal.' },
          { title: 'Inspect Threads & Leads', desc: 'Query prospect conversations, intent classifications, and CRM pipeline stages.' },
          { title: 'Configure Agents & Workflows', desc: 'List agents, toggle workflows, and pull daily summary analytics programmatically.' },
        ].map((c) => (
          <Card key={c.title} className="p-6 rounded-2xl">
            <h3 className="text-sm font-bold text-[#141414]">{c.title}</h3>
            <p className="text-xs text-[#666666] mt-2 leading-relaxed">{c.desc}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function DemoPage() {
  const pushToast = useToastStore((s) => s.push);
  const [submitted, setSubmitted] = useState(false);

  return (
    <div className="max-w-5xl mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
      <div className="lg:col-span-6 space-y-5">
        <span className="eyebrow-pill">
          <Calendar className="h-3.5 w-3.5 text-[#17823E]" /> 30-Minute Live Walkthrough
        </span>
        <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
          See a reply turn into a booked meeting.
        </h1>
        <p className="text-base text-[#666666] leading-relaxed">
          Walk through your outbound stack, multi-client workspaces, approval guardrails, and
          round-robin calendar routing with an engineer.
        </p>
        <div className="space-y-3 pt-2">
          {[
            'Live audit of your Smartlead, Instantly, or LinkedIn reply volume',
            'Custom 6-step Inbox Agent setup tailored to your offer & FAQ',
            'Approval routing in-app, via Email, or Slack interactive buttons',
          ].map((item) => (
            <div key={item} className="flex items-start gap-2.5 text-sm text-[#141414]">
              <CheckCircle2 className="h-4 w-4 text-[#17823E] shrink-0 mt-0.5" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      </div>

      <Card className="lg:col-span-6 p-6 rounded-2xl">
        {submitted ? (
          <div className="py-10 text-center space-y-3">
            <Sparkles className="h-8 w-8 text-[#17823E] mx-auto" />
            <h3 className="text-lg font-bold text-[#141414]">Demo request received</h3>
            <p className="text-xs text-[#666666]">
              Meanwhile, you can create a free workspace immediately and explore the platform.
            </p>
            <Link to="/register" className="inline-block pt-2">
              <Button className="rounded-full">Start free workspace</Button>
            </Link>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(true);
              pushToast({ title: 'Demo request submitted', variant: 'success' });
            }}
            className="space-y-4"
          >
            <h2 className="text-base font-bold text-[#141414]">Request a live demo</h2>
            <input required placeholder="Full name" className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
            <input required type="email" placeholder="Work email" className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
            <input placeholder="Company / Agency name" className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
            <select className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm bg-white">
              <option>Monthly outbound replies: &lt; 1,000</option>
              <option>Monthly outbound replies: 1,000 – 10,000</option>
              <option>Monthly outbound replies: 10,000+</option>
            </select>
            <Button type="submit" className="w-full rounded-full h-11">
              Request Live Demo <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export function AboutPage() {
  return (
    <div className="max-w-4xl mx-auto px-6 py-16 space-y-8">
      <span className="eyebrow-pill">About Neqtra AI</span>
      <h1 className="font-marketing text-3xl md:text-5xl font-bold tracking-tighter text-[#141414]">
        Built for teams that treat replies as pipeline, not chores.
      </h1>
      <p className="text-base text-[#666666] leading-relaxed">
        Outbound teams invest heavily in domains, warmup, copy, and enrichment — then lose deals
        when positive replies wait hours in scattered inboxes. Neqtra AI provides dedicated reply
        infrastructure that unifies every channel, grounds every draft in verified knowledge, and
        books qualified calls onto real calendars with strict tenant isolation.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
        {[
          { icon: ShieldCheck, title: 'Zero Hallucination Guardrails', desc: 'Agents use only approved workspace documents and FAQ entries.' },
          { icon: Mail, title: 'Multi-Channel Native', desc: 'Email sequencers, direct Gmail/Outlook, and authorized LinkedIn tools.' },
          { icon: Sparkles, title: 'Human-in-the-Loop First', desc: 'Approve every draft until you trust Auto-send per category.' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.title} className="p-5 rounded-2xl">
              <Icon className="h-5 w-5 text-[#17823E] mb-3" />
              <h3 className="text-sm font-bold text-[#141414]">{item.title}</h3>
              <p className="text-xs text-[#666666] mt-1.5 leading-relaxed">{item.desc}</p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function RoadmapPage() {
  const milestones = [
    { status: 'Shipped', title: '6-Step Inbox Agent Wizard & Dry-Run Playground', desc: 'Full create/edit configuration, Email/LinkedIn writing notes, and safe dry-run testing.' },
    { status: 'Shipped', title: 'Visual DAG Workflow Builder & Sequences', desc: 'Multi-branch workflows, human approval gates, persistent delays, and no-show recovery.' },
    { status: 'Shipped', title: 'Multi-Workspace Agency Master View & Super Admin', desc: 'Isolated client workspaces, feature flags, plans, and usage metering.' },
    { status: 'In Progress', title: 'External REST API & Hosted MCP Server Parity', desc: 'Workspace-scoped API keys for triage, redrafting, threads, and workflow orchestration.' },
  ];

  return (
    <div className="max-w-4xl mx-auto px-6 py-16 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="eyebrow-pill mb-2">Product Roadmap</span>
          <h1 className="font-marketing text-3xl md:text-4xl font-bold tracking-tighter text-[#141414]">
            What we shipped &amp; what&apos;s next
          </h1>
        </div>
        <Link to="/contact">
          <Button variant="secondary" className="rounded-full">Request a feature</Button>
        </Link>
      </div>

      <div className="space-y-4">
        {milestones.map((m) => (
          <Card key={m.title} className="p-5 rounded-2xl flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-[#141414]">{m.title}</h3>
              <p className="text-xs text-[#666666] mt-1">{m.desc}</p>
            </div>
            <Badge variant={m.status === 'Shipped' ? 'success' : 'brand'}>{m.status}</Badge>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function ContactPage() {
  const pushToast = useToastStore((s) => s.push);
  const [selectedTools, setSelectedTools] = useState<string[]>(['Smartlead']);
  const [sent, setSent] = useState(false);

  const TOOLS = ['Smartlead', 'Instantly', 'Email Bison', 'PlusVibe', 'Lemlist', 'HeyReach', 'Expandi', 'Gmail', 'Outlook', 'HubSpot'];

  const toggleTool = (t: string) =>
    setSelectedTools((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  return (
    <div className="max-w-4xl mx-auto px-6 py-16 grid grid-cols-1 md:grid-cols-12 gap-8">
      <div className="md:col-span-5 space-y-5">
        <span className="eyebrow-pill">Get in Touch</span>
        <h1 className="font-marketing text-3xl font-bold tracking-tighter text-[#141414]">
          Contact Neqtra AI
        </h1>
        <p className="text-sm text-[#666666] leading-relaxed">
          Need high-volume Infra pricing, custom integrations, or security documentation? Reach our
          engineering and sales team directly.
        </p>
        <Card className="p-5 rounded-2xl space-y-3 bg-[#FCFCFC]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#666666]">Sales</p>
            <p className="text-sm font-medium text-[#141414] mt-0.5">sales@neqtra.com</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#666666]">Security</p>
            <p className="text-sm font-medium text-[#141414] mt-0.5">security@neqtra.com</p>
          </div>
        </Card>
      </div>

      <Card className="md:col-span-7 p-6 rounded-2xl">
        {sent ? (
          <div className="py-10 text-center space-y-2">
            <CheckCircle2 className="h-8 w-8 text-[#17823E] mx-auto" />
            <h3 className="text-base font-bold text-[#141414]">Message received</h3>
            <p className="text-xs text-[#666666]">We&apos;ll respond to your work email shortly.</p>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSent(true);
              pushToast({ title: 'Message sent to Neqtra AI team', variant: 'success' });
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input required placeholder="Name" className="h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
              <input required type="email" placeholder="Work email" className="h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
            </div>
            <input placeholder="Company" className="w-full h-10 rounded-lg border border-[#E5E5E5] px-3 text-sm" />
            <div>
              <p className="text-xs font-medium text-[#141414] mb-2">Outbound tools you use</p>
              <div className="flex flex-wrap gap-1.5">
                {TOOLS.map((t) => {
                  const active = selectedTools.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTool(t)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-[#141414] text-white border-[#141414]'
                          : 'bg-white text-[#666666] border-[#E0E0E0]'
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>
            <textarea required rows={4} placeholder="How can we help?" className="w-full rounded-lg border border-[#E5E5E5] p-3 text-sm" />
            <Button type="submit" className="w-full rounded-full h-10">
              Send Message <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export function LegalPage({ type }: { type: 'privacy' | 'terms' | 'cookies' }) {
  const { config } = usePublicWebsiteConfig();
  const studioPage = config.pages[type];
  if (studioPage) {
    return <PublicSectionRenderer page={studioPage} brandTokens={config.brandTokens} />;
  }
  const title =
    type === 'privacy'
      ? 'Privacy Policy'
      : type === 'terms'
        ? 'Terms of Service'
        : 'Cookie Policy';
  return (
    <div className="max-w-3xl mx-auto px-6 py-16 space-y-4">
      <h1 className="font-marketing text-3xl font-bold text-[#141414]">{title}</h1>
      <p className="text-xs text-[#666666]">Effective Date: December 2026</p>
      <p className="text-sm text-[#4B5563] leading-relaxed">
        Neqtra AI enforces strict multi-tenant data isolation, AES-256-GCM encryption for
        third-party credentials, opt-out and unsubscribe compliance, and comprehensive audit
        logging across all customer workspaces. Customer data is never shared across tenants.
      </p>
    </div>
  );
}

export function CustomMarketingPage() {
  const { slug = '' } = useParams();
  const { config, isLoading } = usePublicWebsiteConfig();
  const page = config.pages[slug.toLowerCase()];

  if (isLoading && !page) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center text-xs text-[#666666]">
        Loading page...
      </div>
    );
  }

  if (!page) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-20 text-center space-y-3">
        <h1 className="font-marketing text-2xl font-bold text-[#141414]">Page not found</h1>
        <p className="text-sm text-[#666666]">
          No published Website Studio page exists for slug <span className="font-mono">{slug}</span>.
        </p>
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17823E] hover:underline">
          Return home <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    );
  }

  return <PublicSectionRenderer page={page} brandTokens={config.brandTokens} />;
}
