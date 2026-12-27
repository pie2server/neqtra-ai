import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Zap,
  Calendar,
  Layers,
  Workflow,
  CalendarCheck,
  Bot,
  Inbox,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Building2,
  Headphones,
  Rocket,
  UserCheck,
  Send,
  MessageSquare,
  MessagesSquare,
  Mail,
  Megaphone,
  Plug,
  CheckCircle2,
  BookOpen,
  FileCode2,
  Terminal,
  Info,
  Map,
  PhoneCall,
  Plus,
  Menu,
  X,
} from 'lucide-react';
import { DEFAULT_WEBSITE_NAV } from '@neqtra/types';
import { useAuthStore } from '../store/auth';
import { usePublicWebsiteConfig } from '../hooks/useExperienceConfig';
import { ThemeTokenScope } from '../components/experience/ThemeTokenProvider';
import { ProviderIcon } from '../components/ui/ProviderIcon';
import { SignUpLink } from '../components/SignUpLink';

type MegaMenuKey = 'product' | 'integrations' | 'resources' | null;

const PLATFORM_ITEMS = [
  {
    title: 'Reply Infrastructure',
    desc: 'Everything after the reply, in one layer',
    to: '/features',
    icon: Layers
  },
  {
    title: 'Workflows',
    desc: 'No-shows, reminders, referrals, multichannel',
    to: '/features',
    icon: Workflow
  },
  {
    title: 'Meeting Booking',
    desc: 'Interested replies become meetings on your calendar',
    to: '/features',
    icon: CalendarCheck
  },
  {
    title: 'Inbox Agents',
    desc: 'Every reply answered in under 5 minutes',
    to: '/ai-agents',
    icon: Bot
  },
  {
    title: 'Unified Inbox',
    desc: 'Every reply from every tool and client',
    to: '/features',
    icon: Inbox
  },
  {
    title: 'Smart Follow-ups',
    desc: 'Quiet threads chased until they book',
    to: '/features',
    icon: RefreshCw
  },
  {
    title: 'Approvals',
    desc: 'Human review from the app or Slack',
    to: '/ai-agents',
    icon: ShieldCheck
  },
  {
    title: 'Agent Modes',
    desc: 'Workspace, keyword or sender level',
    to: '/ai-agents',
    icon: Sliders
  },
];

const BUILT_FOR_ITEMS = [
  {
    title: 'Agencies',
    desc: 'Booked meetings for every client',
    to: '/features',
    icon: Building2
  },
  {
    title: 'Sales & SDR teams',
    desc: 'Agents book, reps take the calls',
    to: '/features',
    icon: Headphones
  },
  {
    title: 'Founders',
    desc: 'Wake up to booked meetings',
    to: '/features',
    icon: Rocket
  },
];

const COMPARE_ITEMS = [
  {
    title: 'vs hiring an SDR',
    desc: 'Cost, speed and coverage',
    to: '/pricing',
    icon: UserCheck,
  },
  {
    title: 'vs email automation',
    desc: 'Sequences send. The inbox replies.',
    to: '/features',
    icon: Send,
  },
  {
    title: 'vs chatbots',
    desc: 'Inbox threads, not website chat',
    to: '/ai-agents',
    icon: MessageSquare,
  },
  {
    title: 'vs shared inbox tools',
    desc: 'Viewing vs handling replies',
    to: '/features',
    icon: MessagesSquare,
  },
];

const EMAIL_INTEGRATIONS = [
  { name: 'Smartlead', key: 'smartlead' },
  { name: 'Instantly', key: 'instantly' },
  { name: 'Lemlist', key: 'lemlist' },
  { name: 'Gmail', key: 'gmail' },
  { name: 'Outlook', key: 'outlook' },
  { name: 'SMTP / IMAP', key: 'smtp' },
];

const CHANNEL_AUTOMATION_INTEGRATIONS = [
  { name: 'LinkedIn (Authorized)', key: 'linkedin' },
  { name: 'WhatsApp Business', key: 'whatsapp' },
  { name: 'n8n Workflows', key: 'n8n' },
  { name: 'Signed Webhooks', key: 'webhook' },
];

const CRM_CALENDAR_INTEGRATIONS = [
  { name: 'Google Calendar & Outlook', key: 'googlecalendar' },
  { name: 'Calendly & Cal.com', key: 'calendly' },
  { name: 'HubSpot', key: 'hubspot' },
  { name: 'Salesforce', key: 'salesforce' },
  { name: 'Pipedrive', key: 'pipedrive' },
  { name: 'Slack', key: 'slack' },
];

const FEATURED_TOOL_TILES = [
  { label: 'Smartlead', key: 'smartlead' },
  { label: 'Instantly', key: 'instantly' },
  { label: 'Gmail', key: 'gmail' },
  { label: 'Lemlist', key: 'lemlist' },
  { label: 'WhatsApp', key: 'whatsapp' },
  { label: 'Slack', key: 'slack' },
  { label: 'Calendly', key: 'calendly' },
  { label: 'HubSpot', key: 'hubspot' },
];

export function PublicLayout() {
  const { pathname } = useLocation();
  const user = useAuthStore((s) => (s.accessToken ? s.user : null));
  const { config } = usePublicWebsiteConfig();
  // Set once the menus are changed in the admin area's Website Studio
  const studioNav =
    JSON.stringify(config.navigation) === JSON.stringify(DEFAULT_WEBSITE_NAV)
      ? null
      : config.navigation;
  const [openMenu, setOpenMenu] = useState<MegaMenuKey>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const toggleMenu = (key: MegaMenuKey) => {
    setOpenMenu((prev) => (prev === key ? null : key));
  };

  return (
    <ThemeTokenScope
      tokens={config.brandTokens}
      className="min-h-screen flex flex-col bg-page text-ink"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-strong focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {studioNav?.announcementBar.enabled && (
        <div className="bg-strong text-white text-xs min-h-8 px-4 py-1.5 flex items-center justify-center gap-2 text-center">
          {studioNav.announcementBar.badge && (
            <span className="rounded-full bg-leaf-500 text-[#060814] px-2 py-0.5 text-xs font-semibold shrink-0">
              {studioNav.announcementBar.badge}
            </span>
          )}
          <span>{studioNav.announcementBar.text}</span>
          {studioNav.announcementBar.ctaLabel && studioNav.announcementBar.ctaTo && (
            <Link to={studioNav.announcementBar.ctaTo} className="font-semibold underline shrink-0">
              {studioNav.announcementBar.ctaLabel}
            </Link>
          )}
        </div>
      )}
      {/* Floating Pill Header */}
      <div
        ref={navRef}
        className="sticky top-0 z-40 bg-page/80 px-4 py-3 backdrop-blur-xl sm:px-6"
      >
        <header className="max-w-[84rem] mx-auto h-12 flex items-center justify-between gap-4 lg:px-2">
          {/* Left: Brand + Nav */}
          <div className="contents">
            <Link to="/" className="flex items-center shrink-0">
              <img
                src="/neqtra-logo.png"
                alt="Neqtra AI"
                className="h-7 w-auto object-contain"
              />
            </Link>

            <nav className="hidden md:flex items-center gap-0.5 rounded-full border border-line bg-surface/70 p-1">
              <button
                type="button"
                onClick={() => toggleMenu('product')}
                className={`inline-flex items-center gap-1 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  openMenu === 'product'
                    ? 'bg-well2 text-ink'
                    : 'text-ink2 hover:text-ink hover:bg-well2'
                }`}
              >
                Product
                {openMenu === 'product' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => toggleMenu('integrations')}
                className={`inline-flex items-center gap-1 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  openMenu === 'integrations'
                    ? 'bg-well2 text-ink'
                    : 'text-ink2 hover:text-ink hover:bg-well2'
                }`}
              >
                Integrations
                {openMenu === 'integrations' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink4" />
                )}
              </button>

              <Link
                to="/pricing"
                className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  pathname === '/pricing'
                    ? 'bg-well2 text-ink'
                    : 'text-ink2 hover:text-ink hover:bg-well2'
                }`}
              >
                Pricing
              </Link>

              <button
                type="button"
                onClick={() => toggleMenu('resources')}
                className={`inline-flex items-center gap-1 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  openMenu === 'resources'
                    ? 'bg-well2 text-ink'
                    : 'text-ink2 hover:text-ink hover:bg-well2'
                }`}
              >
                Resources
                {openMenu === 'resources' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink4" />
                )}
              </button>
            </nav>
          </div>

          {/* Right CTAs */}
          <div className="hidden md:flex items-center gap-2.5">
            {user?.isPlatformAdmin && (
              <Link
                to="/admin"
                className="px-3 py-1.5 text-sm font-medium text-ink2 hover:text-ink transition-colors"
              >
                Admin
              </Link>
            )}
            {user ? (
              <Link
                to="/app"
                className="btn-go min-h-10 px-5 text-sm"
              >
                Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-3 py-1.5 text-sm font-medium text-ink2 hover:text-ink transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/register"
                  title="14-day free trial · No card needed · Nothing sends without your approval"
                  className="btn-line hidden min-h-10 px-5 text-sm lg:inline-flex"
                >
                  <Zap className="h-3.5 w-3.5 fill-leaf-500 text-leaf-500" />
                  Start free
                </Link>
                <Link
                  to="/demo"
                  className="btn-go min-h-10 px-5 text-sm"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Get a demo
                </Link>
              </>
            )}
          </div>

          {/* Mobile Hamburger */}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="md:hidden grid h-11 w-11 place-items-center rounded-full border border-line2 text-ink"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </header>

        {/* ==================== MEGA-MENU 1: PRODUCT ==================== */}
        {openMenu === 'product' && (
          <div className="menu-in hidden md:block absolute inset-x-6 top-full mx-auto max-w-5xl z-50">
            <div className="rounded-3xl border border-line2 bg-surface shadow-[0_40px_90px_-20px_rgba(0,0,0,0.75)] overflow-hidden">
              <div className="p-6 grid grid-cols-12 gap-6">
                {/* Col 1: PLATFORM */}
                <div className="col-span-4 space-y-1">
                  <p className="px-2 pb-2 text-xs font-medium text-ink3">
                    Platform
                  </p>
                  {PLATFORM_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-3 p-2 rounded-xl hover:bg-well2 transition-colors"
                      >
                        <span
                          className={`h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink">{item.title}</p>
                          <p className="text-xs text-ink3 leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 2: BUILT FOR */}
                <div className="col-span-2 space-y-1">
                  <p className="px-2 pb-2 text-xs font-medium text-ink3">
                    Built for
                  </p>
                  {BUILT_FOR_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                      >
                        <span
                          className={`h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink">{item.title}</p>
                          <p className="text-xs text-ink3 leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 3: COMPARE */}
                <div className="col-span-3 space-y-1">
                  <p className="px-2 pb-2 text-xs font-medium text-ink3">
                    Compare
                  </p>
                  {COMPARE_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                      >
                        <span className="h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink">{item.title}</p>
                          <p className="text-xs text-ink3 leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 4: Featured Live Reply Preview Card */}
                <div className="col-span-3 rounded-2xl border border-line bg-well p-4 flex flex-col justify-between">
                  <div className="space-y-2.5">
                    <div className="rounded-xl bg-surface border border-line p-2.5 shadow-sm text-xs">
                      <p className="font-semibold text-ink3">Jordan Meyer</p>
                      <p className="text-ink mt-0.5">Thursday works. What time?</p>
                    </div>
                    <div className="ml-6 rounded-xl bg-surface border border-line p-2.5 shadow-sm text-xs text-ink">
                      Thursday at 10:30 or 2:00?
                    </div>
                    <div className="rounded-xl bg-strong text-white p-3 shadow-md flex items-center gap-2.5">
                      <span className="h-7 w-7 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-xs font-bold shrink-0">
                        JM
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold flex items-center gap-1">
                          <CalendarCheck className="h-3 w-3 text-emerald-400" /> Meeting booked
                        </p>
                        <p className="text-[11px] text-white/75 truncate">
                          Thu 10:30 AM · Google Meet
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="pt-5">
                    <h4 className="text-sm font-semibold text-ink leading-snug">
                      See it book a meeting from a real reply
                    </h4>
                    <p className="text-xs text-ink3 mt-1 leading-relaxed">
                      A 20-minute walkthrough on your own replies and your own sending tool.
                    </p>
                    <Link
                      to="/contact"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 mt-3"
                    >
                      Book a demo <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </div>

              <Link
                to="/features"
                className="px-6 py-3 border-t border-line bg-well hover:bg-well2 flex items-center justify-between text-xs font-medium text-ink2 transition-colors"
              >
                <span>See everything in the platform</span>
                <ArrowRight className="h-3.5 w-3.5 text-ink3" />
              </Link>
            </div>
          </div>
        )}

        {/* ==================== MEGA-MENU 2: INTEGRATIONS ==================== */}
        {openMenu === 'integrations' && (
          <div className="menu-in hidden md:block absolute inset-x-6 top-full mx-auto max-w-5xl z-50">
            <div className="rounded-3xl border border-line2 bg-surface shadow-[0_40px_90px_-20px_rgba(0,0,0,0.75)] p-6 grid grid-cols-12 gap-6">
              {/* Col 1: COLD EMAIL & MULTICHANNEL */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Cold email &amp; multichannel
                </p>
                {EMAIL_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-surface border border-line shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-ink">{item.name}</span>
                  </Link>
                ))}
              </div>

              {/* Col 2: MESSAGING & AUTOMATION */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Messaging &amp; automation
                </p>
                {CHANNEL_AUTOMATION_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-surface border border-line shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-ink">{item.name}</span>
                  </Link>
                ))}
                <Link
                  to="/integrations"
                  className="inline-flex items-center gap-1 px-2 pt-3 text-xs font-semibold text-emerald-700 hover:underline"
                >
                  +7 more providers <ArrowRight className="h-3 w-3" />
                </Link>
              </div>

              {/* Col 3: CALENDAR, CRM & MORE */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Calendar, CRM &amp; more
                </p>
                {CRM_CALENDAR_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-surface border border-line shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-ink">{item.name}</span>
                  </Link>
                ))}
              </div>

              {/* Col 4: Request an integration Card */}
              <div className="col-span-3 rounded-2xl border border-line bg-well p-4 flex flex-col justify-between">
                <div className="grid grid-cols-3 gap-2">
                  {FEATURED_TOOL_TILES.map((tile) => (
                    <div
                      key={tile.label}
                      title={tile.label}
                      className="aspect-square rounded-xl bg-surface border border-line/80 shadow-sm flex items-center justify-center"
                    >
                      <ProviderIcon provider={tile.key} size={20} />
                    </div>
                  ))}
                  <Link
                    to="/contact"
                    className="aspect-square rounded-xl border border-dashed border-emerald-400 bg-emerald-50/50 flex items-center justify-center text-emerald-700 hover:bg-emerald-50 transition-colors"
                    aria-label="Request integration"
                  >
                    <Plus className="h-4 w-4" />
                  </Link>
                </div>

                <div className="pt-5">
                  <h4 className="text-sm font-semibold text-ink">Don&apos;t see your tool?</h4>
                  <p className="text-xs text-ink3 mt-1 leading-relaxed">
                    Tell us what you send with. New integrations usually ship within days.
                  </p>
                  <Link
                    to="/contact"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 mt-3"
                  >
                    Request an integration <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== MEGA-MENU 3: RESOURCES ==================== */}
        {openMenu === 'resources' && (
          <div className="menu-in hidden md:block absolute inset-x-6 top-full mx-auto max-w-5xl z-50">
            <div className="rounded-3xl border border-line2 bg-surface shadow-[0_40px_90px_-20px_rgba(0,0,0,0.75)] p-6 grid grid-cols-12 gap-6">
              {/* Col 1: LEARN */}
              <div className="col-span-4 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Learn
                </p>
                {[
                  {
                    title: 'Setup guide',
                    desc: 'From signup to first reply handled',
                    to: '/register',
                    icon: BookOpen
                  },
                  {
                    title: 'How agents work',
                    desc: 'Classification, drafting and approvals',
                    to: '/ai-agents',
                    icon: Bot
                  },
                  {
                    title: 'Automate cold email replies',
                    desc: 'The step-by-step workflow',
                    to: '/features',
                    icon: Mail
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.title}
                      to={item.to}
                      className="flex items-start gap-3 p-2 rounded-xl hover:bg-well2 transition-colors"
                    >
                      <span
                        className={`h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-ink">{item.title}</p>
                        <p className="text-xs text-ink3 mt-0.5">{item.desc}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Col 2: DEVELOPERS */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Developers
                </p>
                <Link
                  to="/integrations"
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-well2 transition-colors"
                >
                  <span className="h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5">
                    <Terminal className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-ink">Webhooks &amp; Connectors</p>
                    <p className="text-xs text-ink3 mt-0.5">
                      Connect n8n, CRMs &amp; custom events
                    </p>
                  </div>
                </Link>
                <Link
                  to="/mcp"
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-well2 transition-colors"
                >
                  <span className="h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-ink">MCP Server</p>
                    <p className="text-xs text-ink3 mt-0.5">Use Neqtra from Claude or Cursor</p>
                  </div>
                </Link>
                <a
                  href="/docs.html"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-well2 transition-colors"
                >
                  <span className="h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5">
                    <FileCode2 className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-ink inline-flex items-center gap-1">
                      API Docs <ArrowUpRight className="h-3 w-3 text-ink3" />
                    </p>
                    <p className="text-xs text-ink3 mt-0.5">REST API reference</p>
                  </div>
                </a>
              </div>

              {/* Col 3: COMPANY */}
              <div className="col-span-2 space-y-1">
                <p className="px-2 pb-2 text-xs font-medium text-ink3">
                  Company
                </p>
                {[
                  { title: 'About', desc: 'Why we built Neqtra AI', to: '/about', icon: Info },
                  { title: 'Integrations', desc: 'Supported channels', to: '/integrations', icon: Plug },
                  { title: 'Roadmap', desc: 'Shipped and next', to: '/roadmap', icon: Rocket },
                  { title: 'Contact', desc: 'Talk to the team', to: '/contact', icon: PhoneCall },
                  { title: 'Pricing', desc: 'Transparent plans', to: '/pricing', icon: Map },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.title}
                      to={item.to}
                      className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-well2 transition-colors"
                    >
                      <span
                        className={`h-7 w-7 rounded-lg border border-line2 bg-well2 text-leaf-500 flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-ink">{item.title}</p>
                        <p className="text-xs text-ink3 mt-0.5">{item.desc}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Col 4: Quick Start Card */}
              <div className="col-span-3 rounded-2xl border border-line bg-well p-4 flex flex-col justify-between">
                <div className="space-y-2">
                  {[
                    { label: 'Connect sending tool', time: '2 min' },
                    { label: 'Teach your agent', time: '2 min' },
                    { label: 'Connect calendar', time: '1 min' },
                  ].map((step) => (
                    <div
                      key={step.label}
                      className="rounded-xl bg-surface border border-line px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="flex items-center gap-2 font-medium text-ink">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        {step.label}
                      </span>
                      <span className="text-ink4 shrink-0">{step.time}</span>
                    </div>
                  ))}
                  <div className="rounded-xl bg-strong text-white px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5">
                    <CalendarCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Ready to book meetings
                  </div>
                </div>

                <div className="pt-4">
                  <h4 className="text-sm font-semibold text-ink">
                    Start your free workspace
                  </h4>
                  <p className="text-xs text-ink3 mt-1 leading-relaxed">
                    Set up in about five minutes. No credit card required.
                  </p>
                  <SignUpLink
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 mt-3"
                    icon={<ArrowRight className="h-3 w-3" />}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Dropdown Drawer */}
        {mobileOpen && (
          <div className="menu-in md:hidden mt-3 rounded-2xl border border-line2 bg-surface p-4 space-y-3">
            <div className="flex flex-col space-y-1 text-sm font-medium">
              <Link to="/features" className="px-3 py-3 text-base rounded-lg hover:bg-well2">
                Product &amp; Features
              </Link>
              <Link to="/ai-agents" className="px-3 py-3 text-base rounded-lg hover:bg-well2">
                AI Agents
              </Link>
              <Link to="/integrations" className="px-3 py-3 text-base rounded-lg hover:bg-well2">
                Integrations
              </Link>
              <Link to="/pricing" className="px-3 py-3 text-base rounded-lg hover:bg-well2">
                Pricing
              </Link>
              <Link to="/contact" className="px-3 py-3 text-base rounded-lg hover:bg-well2">
                Contact
              </Link>
            </div>
            <div className="pt-3 border-t border-line flex flex-col gap-2">
              {user?.isPlatformAdmin && (
                <Link
                  to="/admin"
                  className="btn-line"
                >
                  Admin
                </Link>
              )}
              {user ? (
                <Link
                  to="/app"
                  className="btn-go"
                >
                  Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    className="btn-line"
                  >
                    Login
                  </Link>
                  <Link
                    to="/register"
                    className="btn-go"
                  >
                    <Zap className="h-3.5 w-3.5 text-leaf-500" /> Start free
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <main id="main-content" tabIndex={-1} className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-line bg-well">
        <div className="max-w-6xl mx-auto px-6 py-20 grid grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1fr] gap-x-8 gap-y-12">
          <div className="col-span-2 max-w-sm space-y-5 md:col-span-1">
            <Link to="/" className="inline-flex items-center">
              <img
                src="/neqtra-logo.png"
                alt="Neqtra AI"
                className="h-8 w-auto object-contain"
              />
            </Link>
            <p className="text-sm text-ink3 leading-relaxed">
              {studioNav?.footerTagline ??
                'Your AI Sales Team. Always On. Autonomous multi-tenant AI sales and lead management built for modern revenue teams and agencies.'}
            </p>
          </div>

          {studioNav ? (
            studioNav.footerColumns.slice(0, 3).map((col) => (
              <div key={col.id}>
                <h4 className="text-sm font-medium text-ink mb-5">
                  {col.heading}
                </h4>
                <ul className="space-y-3 text-sm text-ink2">
                  {col.links.map((l) => (
                    <li key={`${l.to}-${l.label}`}>
                      <Link to={l.to} className="hover:text-ink transition-colors">
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <>
                <div>
                  <h4 className="text-sm font-medium text-ink mb-5">
                    Product
                  </h4>
                  <ul className="space-y-3 text-sm text-ink2">
                    <li><Link to="/features" className="hover:text-ink transition-colors">Features</Link></li>
                    <li><Link to="/ai-agents" className="hover:text-ink transition-colors">AI Agents</Link></li>
                    <li><Link to="/integrations" className="hover:text-ink transition-colors">Integrations</Link></li>
                    <li><Link to="/pricing" className="hover:text-ink transition-colors">Pricing</Link></li>
                    <li><Link to="/mcp" className="hover:text-ink transition-colors">MCP Server</Link></li>
                  </ul>
                </div>

                <div>
                  <h4 className="text-sm font-medium text-ink mb-5">
                    Company
                  </h4>
                  <ul className="space-y-3 text-sm text-ink2">
                    <li><Link to="/about" className="hover:text-ink transition-colors">About</Link></li>
                    <li><Link to="/roadmap" className="hover:text-ink transition-colors">Roadmap</Link></li>
                    <li><Link to="/demo" className="hover:text-ink transition-colors">Book a demo</Link></li>
                    <li><Link to="/contact" className="hover:text-ink transition-colors">Contact Sales</Link></li>
                    {user ? (
                      <li><Link to="/app" className="hover:text-ink transition-colors">Open Dashboard</Link></li>
                    ) : (
                      <>
                        <li><Link to="/login" className="hover:text-ink transition-colors">Login</Link></li>
                        <li><Link to="/register" className="hover:text-ink transition-colors">Sign up</Link></li>
                      </>
                    )}
                  </ul>
                </div>

                <div>
                  <h4 className="text-sm font-medium text-ink mb-5">
                    Legal
                  </h4>
                  <ul className="space-y-3 text-sm text-ink2">
                    <li><Link to="/privacy" className="hover:text-ink transition-colors">Privacy Policy</Link></li>
                    <li><Link to="/terms" className="hover:text-ink transition-colors">Terms of Service</Link></li>
                    <li><Link to="/cookies" className="hover:text-ink transition-colors">Cookies</Link></li>
                  </ul>
                </div>
            </>
          )}
        </div>
        <div className="border-t border-line">
          <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col sm:flex-row gap-3 justify-between text-sm text-ink3">
            <span>© {new Date().getFullYear()}{' '}
              {studioNav?.copyrightText ?? 'Neqtra AI. All rights reserved.'}</span>
            <span>Built for strict multi-tenant security &amp; human-in-the-loop control.</span>
          </div>
        </div>
      </footer>
    </ThemeTokenScope>
  );
}
