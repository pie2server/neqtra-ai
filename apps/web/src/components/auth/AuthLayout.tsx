import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bot,
  CalendarCheck,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ProviderIcon } from '../ui/ProviderIcon';

interface AuthLayoutProps {
  mode: 'login' | 'register';
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

const PROVIDERS = [
  { key: 'gmail', name: 'Gmail' },
  { key: 'outlook', name: 'Outlook' },
  { key: 'smartlead', name: 'Smartlead' },
  { key: 'hubspot', name: 'HubSpot' },
  { key: 'slack', name: 'Slack' },
];

export function AuthLayout({ mode, title, subtitle, children, footer }: AuthLayoutProps) {
  const isLogin = mode === 'login';

  return (
    <div className="relative min-h-screen lg:h-screen overflow-x-clip lg:overflow-hidden bg-[#F7FAF9] flex items-center justify-center p-3 sm:p-5 lg:p-6 text-[#0F172A]">
      {/* Soft luminous daylight-mint atmosphere */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.3]"
        style={{
          backgroundImage: 'radial-gradient(#CBD5E1 1px, transparent 1px)',
          backgroundSize: '26px 26px',
        }}
      />
      <div
        className="pointer-events-none fixed -top-36 -left-24 h-[460px] w-[460px] rounded-full opacity-45 blur-3xl"
        style={{ background: 'radial-gradient(circle, #A7F3D0 0%, transparent 70%)' }}
      />
      <div
        className="pointer-events-none fixed -bottom-36 -right-24 h-[460px] w-[460px] rounded-full opacity-35 blur-3xl"
        style={{ background: 'radial-gradient(circle, #BAE6FD 0%, transparent 70%)' }}
      />

      {/* Framed Floating Split Card — fits 1 viewport on desktop */}
      <div className="relative z-10 w-full max-w-[1040px] lg:h-[min(640px,calc(100vh-3rem))] rounded-[28px] bg-white border border-slate-200/80 shadow-[0_24px_64px_-20px_rgba(15,23,42,0.10)] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Panel: Light Porcelain & Mint-Glass Brand Showcase */}
        <div className="hidden lg:flex lg:col-span-5 relative flex-col justify-between p-8 bg-gradient-to-br from-[#F0FDF7] via-[#F5FBF9] to-[#F8FAFC] border-r border-emerald-100/80 text-slate-900 overflow-hidden">
          {/* Soft pastel ambient glows */}
          <div
            className="pointer-events-none absolute -top-24 -right-20 h-72 w-72 rounded-full opacity-55 blur-3xl"
            style={{ background: 'radial-gradient(circle, #6EE7B7 0%, transparent 70%)' }}
          />
          <div
            className="pointer-events-none absolute -bottom-24 -left-20 h-64 w-64 rounded-full opacity-45 blur-3xl"
            style={{ background: 'radial-gradient(circle, #99F6E4 0%, transparent 70%)' }}
          />
          {/* Subtle light orbital rings */}
          <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full border border-emerald-300/35" />
          <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full border border-emerald-200/50" />

          {/* Top: Clean logo + light live status pill */}
          <div className="relative z-10 flex items-center justify-between gap-2">
            <Link to="/" className="inline-flex items-center">
              <img
                src="/neqtra-logo.png"
                alt="Neqtra AI"
                className="h-6 w-auto object-contain"
              />
            </Link>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 border border-emerald-200/90 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 shadow-2xs">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Always On
            </span>
          </div>

          {/* Center: Mode-specific light frosted preview */}
          <div className="relative z-10 my-auto space-y-4">
            <div>
              <h2 className="text-[21px] font-display font-bold tracking-[-0.025em] text-slate-900 leading-snug">
                {isLogin
                  ? 'Your AI sales team, ready when prospects reply.'
                  : 'Launch an isolated AI sales workspace in seconds.'}
              </h2>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                {isLogin
                  ? 'Grounded replies, instant intent classification, and verified calendar booking.'
                  : 'Connect your channels, upload knowledge, and control autonomy per agent.'}
              </p>
            </div>

            {isLogin ? (
              <div className="rounded-2xl bg-white/90 border border-emerald-100/90 backdrop-blur-md p-4 shadow-[0_12px_32px_-12px_rgba(16,185,129,0.14)] space-y-2.5">
                <div className="flex items-center justify-between text-[11px] pb-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-900 flex items-center gap-2">
                    <span className="h-5 w-5 rounded-md bg-emerald-50 border border-emerald-100 flex items-center justify-center p-0.5">
                      <img src="/neqtra-mark.png" alt="" className="h-3.5 w-auto object-contain" />
                    </span>
                    Live Agent Feed
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    ACTIVE
                  </span>
                </div>

                {[
                  {
                    icon: Sparkles,
                    tint: 'bg-emerald-50 text-emerald-600 border-emerald-200/70',
                    title: 'Intent Classified · 96%',
                    meta: 'Sarah Chen · Interested',
                  },
                  {
                    icon: Bot,
                    tint: 'bg-teal-50 text-teal-600 border-teal-200/70',
                    title: 'Reply Grounded in KB',
                    meta: 'Approved in 1.4s',
                  },
                  {
                    icon: CalendarCheck,
                    tint: 'bg-sky-50 text-sky-600 border-sky-200/70',
                    title: 'Meeting Booked',
                    meta: 'Thu 10:30 AM · Verified',
                  },
                ].map((row) => {
                  const Icon = row.icon;
                  return (
                    <div
                      key={row.title}
                      className="flex items-center gap-2.5 rounded-xl bg-slate-50/80 border border-slate-100 px-3 py-2"
                    >
                      <div
                        className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${row.tint}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-slate-900 truncate">
                          {row.title}
                        </p>
                        <p className="text-[10px] text-slate-500 truncate">{row.meta}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl bg-white/90 border border-emerald-100/90 backdrop-blur-md p-4 shadow-[0_12px_32px_-12px_rgba(16,185,129,0.14)] space-y-3">
                {[
                  {
                    title: '14-Day Free Trial · No Card Needed',
                    desc: 'Full access to AI inbox agents, workflows & analytics',
                  },
                  {
                    title: 'Nothing Sends Without Your Approval',
                    desc: 'Review drafts in Approval Queue or enable autonomous mode anytime',
                  },
                  {
                    title: 'Multi-Tenant Agency Ready',
                    desc: 'Isolated workspaces, credentials & role-based access',
                  },
                ].map((item) => (
                  <div key={item.title} className="flex items-start gap-2.5">
                    <div className="h-5 w-5 rounded-full bg-emerald-50 border border-emerald-200/80 flex items-center justify-center shrink-0 mt-0.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900 leading-tight">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{item.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Integration pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {PROVIDERS.map((p) => (
                <div
                  key={p.key}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/95 border border-slate-200/80 px-2.5 py-1 text-[10.5px] font-medium text-slate-700 shadow-2xs"
                >
                  <ProviderIcon provider={p.key} size={12} />
                  <span>{p.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom security strip */}
          <div className="relative z-10 flex items-center justify-between text-[11px] text-slate-500 pt-3 border-t border-emerald-100/90">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Strict tenant isolation
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <Lock className="h-3 w-3 text-slate-400" />
              AES-256
            </span>
          </div>
        </div>

        {/* Right Panel: Crisp White Form Surface */}
        <div className="lg:col-span-7 flex flex-col justify-between p-6 sm:p-8 lg:px-12 lg:py-8 bg-white">
          {/* Top navigation row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Link to="/" className="lg:hidden inline-flex items-center">
                <img
                  src="/neqtra-logo.png"
                  alt="Neqtra AI"
                  className="h-6 w-auto object-contain"
                />
              </Link>
              <Link
                to="/"
                className="hidden lg:inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to home
              </Link>
            </div>

            {/* Segmented switcher */}
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100/90 border border-slate-200/80">
              <Link
                to="/login"
                className={`px-3.5 py-1 rounded-[10px] text-xs font-semibold transition-all ${
                  isLogin
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Login
              </Link>
              <Link
                to="/register"
                className={`px-3.5 py-1 rounded-[10px] text-xs font-semibold transition-all ${
                  !isLogin
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Start free
              </Link>
            </div>
          </div>

          {/* Center Form Block */}
          <div className="w-full max-w-[440px] mx-auto my-auto py-4">
            <div className="mb-5">
              <h1 className="text-2xl font-display font-bold tracking-[-0.025em] text-slate-900">
                {title}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">{subtitle}</p>
            </div>

            {children}
          </div>

          {/* Bottom footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            <div>{footer}</div>
            <div className="flex items-center gap-3 text-slate-400">
              <Link to="/privacy" className="hover:text-slate-900 transition-colors">
                Privacy
              </Link>
              <Link to="/terms" className="hover:text-slate-900 transition-colors">
                Terms
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
