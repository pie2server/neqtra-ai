export type ExperienceScopeType = 'GLOBAL' | 'PLAN' | 'ORGANIZATION';

export type ExperienceDomain =
  | 'BRAND_TOKENS'
  | 'WEBSITE_NAV'
  | 'WEBSITE_PAGE'
  | 'APP_EXPERIENCE'
  | 'COMPONENT_TEMPLATE';

export type ExperienceVersionStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface BrandTokensConfig {
  brandName: string;
  brandTagline: string;
  lightLogoUrl?: string | null;
  darkLogoUrl?: string | null;
  faviconUrl?: string | null;
  displayFont: 'DM Sans' | 'Inter' | 'Plus Jakarta Sans';
  bodyFont: 'Inter' | 'DM Sans' | 'Plus Jakarta Sans';
  monoFont: 'JetBrains Mono' | 'ui-monospace';
  kpiFont: 'Newsreader' | 'Gloock' | 'DM Sans';
  colors: {
    background: string; // e.g. #FFFFFF
    foreground: string; // e.g. #141414
    card: string;
    primary: string;
    primaryForeground: string;
    accent: string; // e.g. #17823E
    accentBright: string; // e.g. #26D968
    sidebarBackground: string; // e.g. #FAF8F5
    border: string; // e.g. #E5E5E5
    mutedForeground: string; // e.g. #6B7280
  };
  radiusPx: number;
}

export interface WebsiteNavLinkItem {
  id: string;
  label: string;
  to: string;
  description?: string;
  badge?: string;
  visible: boolean;
}

export interface WebsiteFooterColumn {
  id: string;
  heading: string;
  links: Array<{ label: string; to: string }>;
}

export interface WebsiteNavConfig {
  announcementBar: {
    enabled: boolean;
    badge?: string;
    text: string;
    ctaLabel?: string;
    ctaTo?: string;
  };
  primaryLinks: WebsiteNavLinkItem[];
  ctaPrimary: { label: string; to: string };
  ctaSecondary: { label: string; to: string };
  footerTagline: string;
  footerColumns: WebsiteFooterColumn[];
  copyrightText: string;
}

export type WebsiteSectionType =
  | 'hero_centered'
  | 'stat_strip'
  | 'feature_grid'
  | 'interactive_step_tabs'
  | 'integration_tile_grid'
  | 'pricing_matrix'
  | 'faq_accordion'
  | 'cta_banner'
  | 'rich_content';

export interface WebsiteSectionBlock {
  id: string;
  type: WebsiteSectionType;
  visible: boolean;
  eyebrow?: string;
  heading?: string;
  subheading?: string;
  ctaPrimary?: { label: string; to: string };
  ctaSecondary?: { label: string; to: string };
  imageUrl?: string;
  imageAlt?: string;
  items?: Array<{
    id: string;
    title: string;
    description?: string;
    stat?: string;
    badge?: string;
    icon?: string;
    bullets?: string[];
  }>;
  bodyParagraphs?: string[];
}

export interface WebsitePageConfig {
  slug: string; // 'home', 'features', 'pricing', etc.
  title: string;
  seo: {
    metaTitle: string;
    metaDescription: string;
    ogImageUrl?: string | null;
  };
  sections: WebsiteSectionBlock[];
}

export const REGISTERED_APP_ROUTES = [
  '/app',
  '/app/agents',
  '/app/inbox',
  '/app/automations',
  '/app/leads',
  '/app/pipeline',
  '/app/contacts',
  '/app/follow-ups',
  '/app/meeting-reminders',
  '/app/integrations',
  '/app/mailboxes',
  '/app/knowledge',
  '/app/api-keys',
  '/app/analytics',
  '/app/team',
  '/app/billing',
  '/app/settings',
] as const;

export type RegisteredAppRoute = (typeof REGISTERED_APP_ROUTES)[number];

export interface AppNavItemConfig {
  route: RegisteredAppRoute;
  label: string;
  group: 'primary' | 'leads' | 'integrations' | 'bottom';
  visible: boolean;
  badge?: string | null;
  order: number;
}

export type DashboardWidgetKey =
  | 'setup_hero'
  | 'kpi_strip'
  | 'reply_funnel'
  | 'daily_activity_chart'
  | 'inbox_agents_summary'
  | 'recent_conversations';

export interface DashboardWidgetConfig {
  key: DashboardWidgetKey;
  title: string;
  visible: boolean;
  order: number;
}

export interface AppExperienceConfig {
  navigation: AppNavItemConfig[];
  dashboard: {
    widgets: DashboardWidgetConfig[];
    setupHeroTitle: string;
    setupHeroSubtitle: string;
    emptyStateTitle: string;
    emptyStateDescription: string;
    emptyStateCtaLabel: string;
  };
  onboarding: {
    checklistVisible: boolean;
    checklistTitle: string;
    steps: Array<{
      step: number;
      title: string;
      description: string;
      to: RegisteredAppRoute | '/app/setup';
    }>;
  };
}

export interface PlatformAnnouncementDTO {
  id: string;
  scopeType: ExperienceScopeType;
  organizationId: string | null;
  planCode: string | null;
  title: string;
  message: string;
  variant: 'info' | 'warning' | 'maintenance';
  ctaLabel: string | null;
  ctaPath: string | null;
  dismissible: boolean;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export interface EffectiveAppExperienceDTO {
  brandTokens: BrandTokensConfig;
  appExperience: AppExperienceConfig;
  announcements: PlatformAnnouncementDTO[];
  entitlements: {
    planCode: string | null;
    modules: Record<string, boolean>;
  };
  resolvedSources: {
    brandTokens: ExperienceScopeType | 'DEFAULT';
    appExperience: ExperienceScopeType | 'DEFAULT';
  };
}

export const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isSafeNavTarget(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) {
    // Resolve the way browsers do (`/\host`, tab/newline tricks become `//host`) and require
    // the result to stay on the same origin.
    const base = 'https://same-origin.invalid';
    try {
      return new URL(trimmed, base).origin === base;
    } catch {
      return false;
    }
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
}

export function contrastRatio(hexA: string, hexB: string): number {
  if (!HEX_COLOR_RE.test(hexA) || !HEX_COLOR_RE.test(hexB)) return 1;
  const la = hexLuminance(hexA);
  const lb = hexLuminance(hexB);
  const bright = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return Number(((bright + 0.05) / (dark + 0.05)).toFixed(2));
}

export const DEFAULT_BRAND_TOKENS: BrandTokensConfig = {
  brandName: 'Neqtra AI',
  brandTagline: 'Your AI Sales Team. Always On.',
  lightLogoUrl: null,
  darkLogoUrl: null,
  faviconUrl: null,
  displayFont: 'DM Sans',
  bodyFont: 'Inter',
  monoFont: 'JetBrains Mono',
  kpiFont: 'Newsreader',
  colors: {
    background: '#FFFFFF',
    foreground: '#141414',
    card: '#FFFFFF',
    primary: '#141414',
    primaryForeground: '#FFFFFF',
    accent: '#17823E',
    accentBright: '#26D968',
    sidebarBackground: '#FAF8F5',
    border: '#E5E5E5',
    mutedForeground: '#6B7280',
  },
  radiusPx: 8,
};

export const DEFAULT_WEBSITE_NAV: WebsiteNavConfig = {
  announcementBar: {
    enabled: true,
    badge: 'NEW',
    text: 'Autonomous AI Inbox Agents + Hosted MCP Server now live across 20+ outbound tools.',
    ctaLabel: 'Explore MCP',
    ctaTo: '/mcp',
  },
  primaryLinks: [
    { id: 'features', label: 'Features', to: '/features', visible: true },
    { id: 'ai-agents', label: 'AI Agents', to: '/ai-agents', visible: true },
    { id: 'integrations', label: 'Integrations', to: '/integrations', visible: true },
    { id: 'pricing', label: 'Pricing', to: '/pricing', visible: true },
    { id: 'mcp', label: 'MCP', to: '/mcp', visible: true },
    { id: 'demo', label: 'Demo', to: '/demo', visible: true },
  ],
  ctaPrimary: { label: 'Start free trial', to: '/register' },
  ctaSecondary: { label: 'Sign in', to: '/login' },
  footerTagline: 'Multi-tenant AI reply infrastructure, meeting booking, and outbound automation.',
  footerColumns: [
    {
      id: 'product',
      heading: 'Product',
      links: [
        { label: 'Features', to: '/features' },
        { label: 'Inbox Agents', to: '/ai-agents' },
        { label: 'Integrations', to: '/integrations' },
        { label: 'Pricing', to: '/pricing' },
      ],
    },
    {
      id: 'company',
      heading: 'Resources',
      links: [
        { label: 'MCP Server', to: '/mcp' },
        { label: 'Book Demo', to: '/demo' },
        { label: 'Roadmap', to: '/roadmap' },
        { label: 'About', to: '/about' },
      ],
    },
    {
      id: 'legal',
      heading: 'Legal',
      links: [
        { label: 'Privacy Policy', to: '/privacy' },
        { label: 'Terms of Service', to: '/terms' },
        { label: 'Cookies', to: '/cookies' },
        { label: 'Contact', to: '/contact' },
      ],
    },
  ],
  copyrightText: 'Neqtra AI. All rights reserved.',
};

export const DEFAULT_APP_EXPERIENCE: AppExperienceConfig = {
  navigation: [
    { route: '/app', label: 'Dashboard', group: 'primary', visible: true, order: 0 },
    { route: '/app/agents', label: 'All inbox agents', group: 'primary', visible: true, order: 1 },
    { route: '/app/inbox', label: 'Unified Inbox', group: 'primary', visible: true, order: 2 },
    { route: '/app/automations', label: 'Workflows', group: 'primary', visible: true, badge: 'NEW', order: 3 },
    { route: '/app/leads', label: 'All leads', group: 'leads', visible: true, order: 4 },
    { route: '/app/pipeline', label: 'Pipeline', group: 'leads', visible: true, order: 5 },
    { route: '/app/contacts', label: 'Contacts', group: 'leads', visible: true, order: 6 },
    { route: '/app/follow-ups', label: 'Follow-ups', group: 'leads', visible: true, order: 7 },
    { route: '/app/meeting-reminders', label: 'Meeting reminders', group: 'leads', visible: true, order: 8 },
    { route: '/app/integrations', label: 'Integrations', group: 'integrations', visible: true, order: 9 },
    { route: '/app/mailboxes', label: 'Mailboxes', group: 'integrations', visible: true, order: 10 },
    { route: '/app/knowledge', label: 'Knowledge Base', group: 'integrations', visible: true, order: 11 },
    { route: '/app/api-keys', label: 'API & MCP Keys', group: 'integrations', visible: true, order: 12 },
    { route: '/app/analytics', label: 'Analytics', group: 'bottom', visible: true, order: 13 },
    { route: '/app/team', label: 'Team', group: 'bottom', visible: true, order: 14 },
    { route: '/app/billing', label: 'Billing', group: 'bottom', visible: true, order: 15 },
    { route: '/app/settings', label: 'Settings', group: 'bottom', visible: true, order: 16 },
  ],
  dashboard: {
    widgets: [
      { key: 'setup_hero', title: 'Onboarding Hero', visible: true, order: 0 },
      { key: 'kpi_strip', title: 'Core Pipeline KPIs', visible: true, order: 1 },
      { key: 'reply_funnel', title: 'Reply Attribution Funnel', visible: true, order: 2 },
      { key: 'daily_activity_chart', title: 'Daily Leads & Replies Trend', visible: true, order: 3 },
      { key: 'inbox_agents_summary', title: 'Inbox Agents Roster', visible: true, order: 4 },
      { key: 'recent_conversations', title: 'Recent Conversations', visible: true, order: 5 },
    ],
    setupHeroTitle: 'Get your first agent live',
    setupHeroSubtitle: 'Connect your outbound tools, train your AI playbook, and launch automated replies.',
    emptyStateTitle: 'No reply activity recorded yet',
    emptyStateDescription: 'Connect an email or LinkedIn sequencer and activate an inbox agent to start receiving live replies.',
    emptyStateCtaLabel: 'Create first AI agent',
  },
  onboarding: {
    checklistVisible: true,
    checklistTitle: 'Setup checklist',
    steps: [
      {
        step: 1,
        title: 'Create your first agent',
        description: 'Pick a starting point and answer a few questions.',
        to: '/app/setup',
      },
      {
        step: 2,
        title: 'Connect an outbound tool',
        description: 'Smartlead, Instantly, Gmail, Outlook and more. We verify the connection.',
        to: '/app/integrations',
      },
      {
        step: 3,
        title: 'Test & refine replies',
        description: 'Run dry-run playground simulations grounded in your knowledge base.',
        to: '/app/agents',
      },
      {
        step: 4,
        title: 'Review approvals & launch',
        description: 'Approve AI drafts or enable per-category auto-send safely.',
        to: '/app/inbox',
      },
    ],
  },
};

export const DEFAULT_WEBSITE_HOME_PAGE: WebsitePageConfig = {
  slug: 'home',
  title: 'Neqtra AI — Autonomous AI Reply Infrastructure',
  seo: {
    metaTitle: 'Neqtra AI — Your AI Sales Team. Always On.',
    metaDescription:
      'Unify outbound replies, AI Inbox Agents, approvals, verified calendar booking, and CRM automation in one multi-tenant platform.',
    ogImageUrl: null,
  },
  sections: [
    {
      id: 'hero',
      type: 'hero_centered',
      visible: true,
      eyebrow: 'AUTONOMOUS REPLY INFRASTRUCTURE',
      heading: 'Every outbound reply handled in under 5 minutes.',
      subheading:
        'Connect Smartlead, Instantly, Gmail, Outlook, and LinkedIn tools. Let grounded AI agents qualify leads, handle objections, and book real meetings on your calendar.',
      ctaPrimary: { label: 'Start free trial', to: '/register' },
      ctaSecondary: { label: 'Explore interactive demo', to: '/demo' },
    },
    {
      id: 'stats',
      type: 'stat_strip',
      visible: true,
      items: [
        { id: 's1', title: 'AI Drafting SLA', stat: '< 5 min', description: 'Automated intent & draft turnaround' },
        { id: 's2', title: 'Native Connectors', stat: '20+', description: 'Sequencers, mailboxes, CRMs & calendars' },
        { id: 's3', title: 'Approval Guardrails', stat: '100%', description: 'Human-in-the-loop & workspace isolation' },
        { id: 's4', title: 'Booking Verification', stat: 'Live Slots', description: 'Real calendar availability checks' },
      ],
    },
    {
      id: 'what-is',
      type: 'feature_grid',
      visible: true,
      eyebrow: 'PLATFORM ARCHITECTURE',
      heading: 'Everything between a prospect reply and a booked meeting',
      items: [
        {
          id: 'f1',
          title: 'Unified Multi-Channel Inbox',
          description:
            'Every reply from Smartlead, Instantly, Email Bison, PlusVibe, Lemlist, HeyReach, Expandi, Gmail, and Outlook in one queue.',
        },
        {
          id: 'f2',
          title: 'Inbox Agents (<5 min)',
          description:
            'Two-stage AI (Understanding + Drafting) classifies every reply, grounds answers in your knowledge base, and drafts in your voice.',
        },
        {
          id: 'f3',
          title: 'Verified Calendar Booking',
          description:
            'Checks live availability across Google Calendar, Outlook, Calendly, and Cal.com to propose real slots or distribute round-robin.',
        },
        {
          id: 'f4',
          title: 'Approvals & Guardrails',
          description:
            'Run in Suggest Only, Approval Required (app or Slack), or per-category Auto-send with strict safety locks.',
        },
      ],
    },
    {
      id: 'how-it-works',
      type: 'interactive_step_tabs',
      visible: true,
      eyebrow: 'HOW IT WORKS',
      heading: 'Go live in three structured steps',
      items: [
        {
          id: 'connect',
          badge: '1. Connect',
          title: 'Connect your outbound sequencers, mailboxes & calendars',
          description:
            'Link Smartlead, Instantly, Email Bison, HeyReach, Gmail, or Outlook plus Google/Outlook Calendar in under two minutes.',
          bullets: [
            'Webhook + API reply ingestion preserves full email & LinkedIn threads',
            'Client workspaces isolate each brand, mailbox, and knowledge base',
            'Out-of-office and automated bounce loops are filtered out automatically',
          ],
        },
        {
          id: 'teach',
          badge: '2. Teach',
          title: 'Auto-fill company context & test in the Playground',
          description:
            'Paste your company URL, case studies, FAQ, and tone rules. Every agent learns from your redrafts and standing instructions.',
          bullets: [
            '10 sales styles + separate Email & LinkedIn writing rules',
            'Trigger keywords & human-takeover stop domains per agent',
            'Free dry-run Playground lets you test replies before sending a single email',
          ],
        },
        {
          id: 'book',
          badge: '3. Book',
          title: 'Approve or auto-send replies that book meetings',
          description:
            'Interested prospects receive grounded answers with live calendar slots. No-shows and quiet threads are followed up automatically.',
          bullets: [
            'Per-category approval rules (Auto-send vs Needs approval)',
            'Visual DAG workflows handle referrals, Slack escalations & CRM pushes',
            'Real-time attribution across leads, meetings, and pipeline value',
          ],
        },
      ],
    },
    {
      id: 'cta',
      type: 'cta_banner',
      visible: true,
      heading: 'Ready to automate your sales inbox safely?',
      subheading: 'Deploy multi-tenant AI agents with strict workspace isolation and human approvals.',
      ctaPrimary: { label: 'Create workspace', to: '/register' },
      ctaSecondary: { label: 'View pricing', to: '/pricing' },
    },
  ],
};

export interface PlanEntitlementSpec {
  key: string;
  label: string;
  description: string;
}

export const PLAN_ENTITLEMENT_CATALOG: PlanEntitlementSpec[] = [
  { key: 'unifiedInbox', label: 'Unified Multi-Channel Inbox', description: 'Email and LinkedIn thread ingestion, drafts, and approval workflows' },
  { key: 'workflowBuilder', label: 'Visual Workflow Builder', description: 'Multi-step DAG automations, delays, and BullMQ recovery' },
  { key: 'mcpAccess', label: 'MCP Tool Server Access', description: 'Model Context Protocol endpoints for external AI assistants' },
  { key: 'apiAccess', label: 'Developer REST API & Keys', description: 'Programmatic tenant API access via SHA-256 scoped keys' },
  { key: 'customBranding', label: 'Tenant Experience Branding', description: 'Custom organization logo, color tokens, and layout overrides' },
  { key: 'prioritySupport', label: 'Priority SLA Support', description: 'Dedicated support queue and SLA escalation routing' },
];

