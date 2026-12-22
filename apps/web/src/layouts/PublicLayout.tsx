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
import { useAuthStore } from '../store/auth';
import { ProviderIcon } from '../components/ui/ProviderIcon';
import { usePublicWebsiteConfig } from '../hooks/useExperienceConfig';
import { ThemeTokenScope } from '../components/experience/ThemeTokenProvider';

type MegaMenuKey = 'product' | 'integrations' | 'resources' | null;

const PLATFORM_ITEMS = [
  {
    title: 'Reply Infrastructure',
    desc: 'Everything after the reply, in one layer',
    to: '/features',
    icon: Layers,
    color: 'bg-blue-500',
  },
  {
    title: 'Workflows',
    desc: 'No-shows, reminders, referrals, multichannel',
    to: '/features',
    icon: Workflow,
    color: 'bg-fuchsia-500',
  },
  {
    title: 'Meeting Booking',
    desc: 'Interested replies become meetings on your calendar',
    to: '/features',
    icon: CalendarCheck,
    color: 'bg-sky-500',
  },
  {
    title: 'Inbox Agents',
    desc: 'Every reply answered in under 5 minutes',
    to: '/ai-agents',
    icon: Bot,
    color: 'bg-violet-500',
  },
  {
    title: 'Unified Inbox',
    desc: 'Every reply from every tool and client',
    to: '/features',
    icon: Inbox,
    color: 'bg-emerald-500',
  },
  {
    title: 'Smart Follow-ups',
    desc: 'Quiet threads chased until they book',
    to: '/features',
    icon: RefreshCw,
    color: 'bg-amber-500',
  },
  {
    title: 'Approvals',
    desc: 'Human review from the app or Slack',
    to: '/ai-agents',
    icon: ShieldCheck,
    color: 'bg-teal-500',
  },
  {
    title: 'Agent Modes',
    desc: 'Workspace, keyword or sender level',
    to: '/ai-agents',
    icon: Sliders,
    color: 'bg-slate-600',
  },
];

const BUILT_FOR_ITEMS = [
  {
    title: 'Agencies',
    desc: 'Booked meetings for every client',
    to: '/features',
    icon: Building2,
    color: 'bg-orange-500',
  },
  {
    title: 'Sales & SDR teams',
    desc: 'Agents book, reps take the calls',
    to: '/features',
    icon: Headphones,
    color: 'bg-indigo-500',
  },
  {
    title: 'Founders',
    desc: 'Wake up to booked meetings',
    to: '/features',
    icon: Rocket,
    color: 'bg-pink-500',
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
  const user = useAuthStore((s) => s.user);
  const { config } = usePublicWebsiteConfig();
  const [openMenu, setOpenMenu] = useState<MegaMenuKey>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  const ann = config.navigation.announcementBar;
  const brand = config.brandTokens;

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
    <ThemeTokenScope tokens={brand} className="min-h-screen flex flex-col bg-white text-[#141414]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-[#111827] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Top Announcement Bar */}
      {ann.enabled && (
        <div className="bg-[#141414] text-white text-xs h-8 px-4 flex items-center justify-center gap-2 text-center">
          {ann.badge && (
            <span className="rounded-full bg-[#26D968] text-[#141414] px-2 py-0.5 text-[10px] font-bold uppercase shrink-0">
              {ann.badge}
            </span>
          )}
          <span className="truncate">{ann.text}</span>
          {ann.ctaLabel && ann.ctaTo && (
            <Link
              to={ann.ctaTo}
              className="font-semibold text-[#26D968] hover:underline shrink-0 inline-flex items-center gap-0.5"
            >
              {ann.ctaLabel} <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </div>
      )}

      {/* Floating Pill Header */}
      <div
        ref={navRef}
        className="sticky top-0 z-40 px-4 sm:px-6 pt-3 pb-2 bg-white/80 backdrop-blur-md"
      >
        <header className="max-w-6xl mx-auto uf-nav-pill px-4 sm:px-5 h-[60px] flex items-center justify-between gap-4">
          {/* Left: Brand + Nav */}
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2 shrink-0">
              {brand.lightLogoUrl ? (
                <img src={brand.lightLogoUrl} alt={brand.brandName} className="h-7 w-auto object-contain" />
              ) : (
                <div
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-white font-display font-bold text-xs"
                  style={{ backgroundColor: brand.colors.primary }}
                >
                  {brand.brandName.slice(0, 1).toUpperCase()}
                </div>
              )}
              <span className="font-display font-bold text-[15px] tracking-tight text-[#111827]">
                {brand.brandName}
              </span>
            </Link>

            <nav className="hidden lg:flex items-center gap-1">
              <button
                type="button"
                onClick={() => toggleMenu('product')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  openMenu === 'product'
                    ? 'bg-[#F3F4F6] text-[#111827]'
                    : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F9FAFB]'
                }`}
              >
                Product
                {openMenu === 'product' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#9CA3AF]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => toggleMenu('integrations')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  openMenu === 'integrations'
                    ? 'bg-[#F3F4F6] text-[#111827]'
                    : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F9FAFB]'
                }`}
              >
                Integrations
                {openMenu === 'integrations' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#9CA3AF]" />
                )}
              </button>

              <Link
                to="/pricing"
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  pathname === '/pricing'
                    ? 'text-[#111827] font-semibold'
                    : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F9FAFB]'
                }`}
              >
                Pricing
              </Link>

              <button
                type="button"
                onClick={() => toggleMenu('resources')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  openMenu === 'resources'
                    ? 'bg-[#F3F4F6] text-[#111827]'
                    : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F9FAFB]'
                }`}
              >
                Resources
                {openMenu === 'resources' ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#9CA3AF]" />
                )}
              </button>
            </nav>
          </div>

          {/* Right CTAs */}
          <div className="hidden lg:flex items-center gap-2.5 shrink-0">
            {user ? (
              <div className="flex items-center gap-2">
                {user.isPlatformAdmin && (
                  <Link
                    to="/admin"
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-white text-xs font-semibold transition-colors"
                  >
                    Admin Console <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
                <Link
                  to="/app"
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold transition-colors"
                >
                  Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <>
                <Link
                  to={config.navigation.ctaSecondary.to}
                  className="px-3 py-1.5 text-sm font-medium text-[#374151] hover:text-[#111827] transition-colors"
                >
                  {config.navigation.ctaSecondary.label}
                </Link>
                <Link
                  to={config.navigation.ctaPrimary.to}
                  className="uf-btn-secondary inline-flex items-center gap-1.5 h-9 px-3.5 text-xs"
                >
                  <Zap className="h-3.5 w-3.5 fill-[#141414]" />
                  {config.navigation.ctaPrimary.label}
                </Link>
                <Link
                  to="/demo"
                  className="uf-btn-primary inline-flex items-center gap-1.5 h-9 px-4 text-xs"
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
            className="lg:hidden p-1.5 rounded-lg text-[#4B5563] hover:bg-[#F3F4F6]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </header>

        {/* ==================== MEGA-MENU 1: PRODUCT ==================== */}
        {openMenu === 'product' && (
          <div className="hidden lg:block absolute left-1/2 -translate-x-1/2 top-full mt-1 w-[calc(100%-3rem)] max-w-4xl z-50">
            <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_20px_50px_rgba(16,24,40,0.12)] overflow-hidden">
              <div className="p-6 grid grid-cols-12 gap-6">
                {/* Col 1: PLATFORM */}
                <div className="col-span-4 space-y-1">
                  <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                    Platform
                  </p>
                  {PLATFORM_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-3 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                      >
                        <span
                          className={`h-7 w-7 rounded-lg ${item.color} text-white flex items-center justify-center shrink-0 mt-0.5`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827]">{item.title}</p>
                          <p className="text-[11px] text-[#6B7280] leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 2: BUILT FOR */}
                <div className="col-span-2 space-y-1">
                  <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                    Built for
                  </p>
                  {BUILT_FOR_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                      >
                        <span
                          className={`h-7 w-7 rounded-lg ${item.color} text-white flex items-center justify-center shrink-0 mt-0.5`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827]">{item.title}</p>
                          <p className="text-[11px] text-[#6B7280] leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 3: COMPARE */}
                <div className="col-span-3 space-y-1">
                  <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                    Compare
                  </p>
                  {COMPARE_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.title}
                        to={item.to}
                        className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                      >
                        <span className="h-7 w-7 rounded-lg bg-[#1F2937] text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827]">{item.title}</p>
                          <p className="text-[11px] text-[#6B7280] leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>

                {/* Col 4: Featured Live Reply Preview Card */}
                <div className="col-span-3 rounded-2xl border border-[#E5E7EB] bg-gradient-to-b from-emerald-50/70 via-white to-white p-4 flex flex-col justify-between">
                  <div className="space-y-2.5">
                    <div className="rounded-xl bg-white border border-[#E5E7EB] p-2.5 shadow-sm text-[11px]">
                      <p className="font-semibold text-[#6B7280]">Jordan Meyer</p>
                      <p className="text-[#111827] mt-0.5">Thursday works. What time?</p>
                    </div>
                    <div className="ml-6 rounded-xl bg-white border border-[#E5E7EB] p-2.5 shadow-sm text-[11px] text-[#111827]">
                      Thursday at 10:30 or 2:00?
                    </div>
                    <div className="rounded-xl bg-[#111827] text-white p-3 shadow-md flex items-center gap-2.5">
                      <span className="h-7 w-7 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-xs font-bold shrink-0">
                        JM
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold flex items-center gap-1">
                          <CalendarCheck className="h-3 w-3 text-emerald-400" /> Meeting booked
                        </p>
                        <p className="text-[10px] text-white/75 truncate">
                          Thu 10:30 AM · Google Meet
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="pt-5">
                    <h4 className="text-sm font-semibold text-[#111827] leading-snug">
                      See it book a meeting from a real reply
                    </h4>
                    <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">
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
                className="px-6 py-3 border-t border-[#F1F3F6] bg-[#FAFAFB] hover:bg-[#F3F4F6] flex items-center justify-between text-xs font-medium text-[#374151] transition-colors"
              >
                <span>See everything in the platform</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#6B7280]" />
              </Link>
            </div>
          </div>
        )}

        {/* ==================== MEGA-MENU 2: INTEGRATIONS ==================== */}
        {openMenu === 'integrations' && (
          <div className="hidden lg:block absolute left-1/2 -translate-x-1/2 top-full mt-1 w-[calc(100%-3rem)] max-w-4xl z-50">
            <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_20px_50px_rgba(16,24,40,0.12)] p-6 grid grid-cols-12 gap-6">
              {/* Col 1: COLD EMAIL & MULTICHANNEL */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Cold email &amp; multichannel
                </p>
                {EMAIL_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-white border border-[#E5E7EB] shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-[#111827]">{item.name}</span>
                  </Link>
                ))}
              </div>

              {/* Col 2: MESSAGING & AUTOMATION */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Messaging &amp; automation
                </p>
                {CHANNEL_AUTOMATION_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-white border border-[#E5E7EB] shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-[#111827]">{item.name}</span>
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
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Calendar, CRM &amp; more
                </p>
                {CRM_CALENDAR_INTEGRATIONS.map((item) => (
                  <Link
                    key={item.name}
                    to="/integrations"
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                  >
                    <span className="h-8 w-8 rounded-lg bg-white border border-[#E5E7EB] shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.key} size={18} />
                    </span>
                    <span className="text-xs font-semibold text-[#111827]">{item.name}</span>
                  </Link>
                ))}
              </div>

              {/* Col 4: Request an integration Card */}
              <div className="col-span-3 rounded-2xl border border-[#E5E7EB] bg-gradient-to-b from-emerald-100/70 via-emerald-50/30 to-white p-4 flex flex-col justify-between">
                <div className="grid grid-cols-3 gap-2">
                  {FEATURED_TOOL_TILES.map((tile) => (
                    <div
                      key={tile.label}
                      title={tile.label}
                      className="aspect-square rounded-xl bg-white border border-[#E5E7EB]/80 shadow-sm flex items-center justify-center"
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
                  <h4 className="text-sm font-semibold text-[#111827]">Don&apos;t see your tool?</h4>
                  <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">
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
          <div className="hidden lg:block absolute left-1/2 -translate-x-1/2 top-full mt-1 w-[calc(100%-3rem)] max-w-4xl z-50">
            <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_20px_50px_rgba(16,24,40,0.12)] p-6 grid grid-cols-12 gap-6">
              {/* Col 1: LEARN */}
              <div className="col-span-4 space-y-1">
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Learn
                </p>
                {[
                  {
                    title: 'Setup guide',
                    desc: 'From signup to first reply handled',
                    to: '/register',
                    icon: BookOpen,
                    color: 'bg-amber-500',
                  },
                  {
                    title: 'How agents work',
                    desc: 'Classification, drafting and approvals',
                    to: '/ai-agents',
                    icon: Bot,
                    color: 'bg-violet-500',
                  },
                  {
                    title: 'Automate cold email replies',
                    desc: 'The step-by-step workflow',
                    to: '/features',
                    icon: Mail,
                    color: 'bg-blue-500',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.title}
                      to={item.to}
                      className="flex items-start gap-3 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                    >
                      <span
                        className={`h-7 w-7 rounded-lg ${item.color} text-white flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-[#111827]">{item.title}</p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">{item.desc}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Col 2: DEVELOPERS */}
              <div className="col-span-3 space-y-1">
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Developers
                </p>
                <Link
                  to="/integrations"
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                >
                  <span className="h-7 w-7 rounded-lg bg-[#1F2937] text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Terminal className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">Webhooks &amp; Connectors</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      Connect n8n, CRMs &amp; custom events
                    </p>
                  </div>
                </Link>
                <a
                  href="/api/docs"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                >
                  <span className="h-7 w-7 rounded-lg bg-slate-700 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <FileCode2 className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1">
                      API Docs <ArrowUpRight className="h-3 w-3 text-[#6B7280]" />
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">REST API reference</p>
                  </div>
                </a>
              </div>

              {/* Col 3: COMPANY */}
              <div className="col-span-2 space-y-1">
                <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#9CA3AF]">
                  Company
                </p>
                {[
                  { title: 'About', desc: 'Why we built Neqtra AI', to: '/about', icon: Info, color: 'bg-teal-500' },
                  { title: 'MCP Server', desc: '47 tools for AI IDEs', to: '/mcp', icon: Terminal, color: 'bg-indigo-500' },
                  { title: 'Roadmap', desc: 'Shipped & planned', to: '/roadmap', icon: Map, color: 'bg-emerald-500' },
                  { title: 'Contact', desc: 'Talk to the team', to: '/contact', icon: PhoneCall, color: 'bg-orange-500' },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.title}
                      to={item.to}
                      className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-[#F8F9FB] transition-colors"
                    >
                      <span
                        className={`h-7 w-7 rounded-lg ${item.color} text-white flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-[#111827]">{item.title}</p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">{item.desc}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Col 4: Quick Start Card */}
              <div className="col-span-3 rounded-2xl border border-[#E5E7EB] bg-gradient-to-b from-emerald-50/70 via-white to-white p-4 flex flex-col justify-between">
                <div className="space-y-2">
                  {[
                    { label: 'Connect sending tool', time: '2 min' },
                    { label: 'Teach your agent', time: '2 min' },
                    { label: 'Connect calendar', time: '1 min' },
                  ].map((step) => (
                    <div
                      key={step.label}
                      className="rounded-xl bg-white border border-[#E5E7EB] px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="flex items-center gap-2 font-medium text-[#111827]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        {step.label}
                      </span>
                      <span className="text-[#9CA3AF] shrink-0">{step.time}</span>
                    </div>
                  ))}
                  <div className="rounded-xl bg-[#111827] text-white px-3 py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1.5">
                    <CalendarCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Ready to book meetings
                  </div>
                </div>

                <div className="pt-4">
                  <h4 className="text-sm font-semibold text-[#111827]">
                    Start your free workspace
                  </h4>
                  <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">
                    Set up in about five minutes. No credit card required.
                  </p>
                  <Link
                    to="/register"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 mt-3"
                  >
                    Start free <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Dropdown Drawer */}
        {mobileOpen && (
          <div className="lg:hidden max-w-5xl mx-auto mt-2 rounded-2xl border border-[#E5E7EB] bg-white shadow-lg p-4 space-y-3">
            <div className="flex flex-col space-y-1 text-sm font-medium">
              <Link to="/features" className="px-3 py-2 rounded-lg hover:bg-[#F8F9FB]">
                Product &amp; Features
              </Link>
              <Link to="/ai-agents" className="px-3 py-2 rounded-lg hover:bg-[#F8F9FB]">
                AI Agents
              </Link>
              <Link to="/integrations" className="px-3 py-2 rounded-lg hover:bg-[#F8F9FB]">
                Integrations
              </Link>
              <Link to="/pricing" className="px-3 py-2 rounded-lg hover:bg-[#F8F9FB]">
                Pricing
              </Link>
              <Link to="/contact" className="px-3 py-2 rounded-lg hover:bg-[#F8F9FB]">
                Contact
              </Link>
            </div>
            <div className="pt-3 border-t border-[#F1F3F6] flex flex-col gap-2">
              {user ? (
                <div className="flex flex-col gap-2">
                  {user.isPlatformAdmin && (
                    <Link
                      to="/admin"
                      className="h-10 rounded-xl bg-[#10B981] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      Admin Console <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                  <Link
                    to="/app"
                    className="h-10 rounded-xl bg-[#111827] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ) : (
                <>
                  <Link
                    to="/login"
                    className="h-10 rounded-xl border border-[#E5E7EB] text-xs font-semibold text-[#111827] flex items-center justify-center"
                  >
                    Log in
                  </Link>
                  <Link
                    to="/register"
                    className="h-10 rounded-xl bg-[#111827] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Zap className="h-3.5 w-3.5" /> Start free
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

      <footer className="border-t border-[#E0E0E0] bg-[#FCFCFC]">
        {/* 4-Card Product Highlight Strip */}
        <div className="max-w-6xl mx-auto px-6 pt-12 pb-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { title: 'Inbox Agents', desc: 'Every reply answered in <5 min', to: '/ai-agents' },
              { title: 'Unified Inbox', desc: 'Email + LinkedIn in one queue', to: '/features' },
              { title: 'Book a Demo', desc: '30-min live workflow walkthrough', to: '/demo' },
              { title: 'MCP & REST API', desc: 'Automate from Claude or Cursor', to: '/mcp' },
            ].map((card) => (
              <Link
                key={card.title}
                to={card.to}
                className="rounded-2xl border border-[#E0E0E0] bg-white p-4 hover:border-[#141414] transition-colors flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-bold text-[#141414]">{card.title}</p>
                  <p className="text-[11px] text-[#666666] mt-0.5">{card.desc}</p>
                </div>
                <ArrowUpRight className="h-4 w-4 text-[#666666] shrink-0" />
              </Link>
            ))}
          </div>
        </div>

        <div className="max-w-6xl mx-auto px-6 pb-12 pt-4 grid grid-cols-1 md:grid-cols-5 gap-8">
          <div className="md:col-span-2 space-y-3">
            <div className="flex items-center gap-2">
              <div
                className="h-7 w-7 rounded-md flex items-center justify-center text-white font-display font-bold text-xs"
                style={{ backgroundColor: brand.colors.primary }}
              >
                {brand.brandName.slice(0, 1).toUpperCase()}
              </div>
              <span className="font-display font-bold text-sm text-[#141414]">{brand.brandName}</span>
            </div>
            <p className="text-xs text-[#666666] leading-relaxed max-w-xs">
              {config.navigation.footerTagline}
            </p>
            <Link
              to="/demo"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17823E] hover:underline"
            >
              Talk to a founder <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {config.navigation.footerColumns.slice(0, 3).map((col) => (
            <div key={col.id}>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#141414] mb-3">
                {col.heading}
              </h4>
              <ul className="space-y-2 text-xs text-[#666666]">
                {col.links.map((l) => (
                  <li key={`${col.id}-${l.to}-${l.label}`}>
                    <Link to={l.to} className="hover:text-[#141414]">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-[#E0E0E0]">
          <div className="max-w-6xl mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between text-xs text-[#666666]">
            <span>© {new Date().getFullYear()} {config.navigation.copyrightText}</span>
            <span>Built for strict multi-tenant security &amp; human-in-the-loop control.</span>
          </div>
        </div>
      </footer>
    </ThemeTokenScope>
  );
}
