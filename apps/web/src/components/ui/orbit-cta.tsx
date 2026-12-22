import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  Calendar,
  Mail,
  MessageCircle,
  PhoneCall,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/cn';

type OrbitRing = {
  radius: number;
  duration: number;
  icons: LucideIcon[];
  reverse?: boolean;
};

const DEFAULT_ORBITS: OrbitRing[] = [
  { radius: 90, duration: 28, icons: [Mail, Calendar, MessageCircle] },
  { radius: 140, duration: 40, icons: [Bot, Users, PhoneCall, Workflow], reverse: true },
];

export interface OrbitCtaProps {
  title?: string;
  description?: string;
  ctaLabel?: string;
  ctaTo?: string;
  secondaryLabel?: string;
  secondaryTo?: string;
  orbits?: OrbitRing[];
  className?: string;
}

/**
 * Call-to-action whose button sits at the center of slowly counter-rotating
 * rings of upright app icons. Adapted from MC²'s Orbit CTA for framer-motion
 * and Tailwind CSS v3.
 */
export function OrbitCta({
  title = 'Every tool your team uses, in one orbit.',
  description = 'Inboxes, calls, AI agents, calendars and workflows talk to each other. Set it up once and let the busywork run itself.',
  ctaLabel = 'Start free',
  ctaTo = '/register',
  secondaryLabel,
  secondaryTo,
  orbits = DEFAULT_ORBITS,
  className,
}: OrbitCtaProps) {
  return (
    <div
      className={cn(
        'relative isolate mx-auto flex w-full max-w-5xl flex-col items-center overflow-hidden rounded-[2rem] border border-[#E5E7EB] bg-[#FAFAFB] px-6 pt-9 pb-7 text-center shadow-[0_24px_60px_-28px_rgba(20,32,42,0.16)]',
        className
      )}
    >
      {/* Subtle ambient glow matching Neqtra brand */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 h-48 w-[420px] rounded-full opacity-25 blur-3xl"
        style={{ background: 'radial-gradient(circle, #39C95A 0%, transparent 70%)' }}
      />

      <motion.h2
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-xl font-display text-2xl font-bold tracking-[-0.025em] text-[#111827] leading-tight sm:text-3xl"
      >
        {title}
      </motion.h2>

      <motion.p
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 mt-2.5 max-w-md text-xs sm:text-sm text-[#4B5563] leading-relaxed"
      >
        {description}
      </motion.p>

      <div
        className="relative mt-4 grid h-[270px] w-full max-w-[320px] place-items-center"
        style={{
          WebkitMaskImage: 'linear-gradient(to bottom, black 64%, transparent)',
          maskImage: 'linear-gradient(to bottom, black 64%, transparent)',
        }}
      >
        {orbits.map((o) => (
          <div
            key={o.radius}
            className="absolute rounded-full border border-dashed border-[#D1D5DB]"
            style={{ width: o.radius * 2, height: o.radius * 2 }}
          >
            {/* Ring turns; each icon counter-rotates at the same speed to stay upright */}
            <div
              className="absolute inset-0 motion-safe:animate-[orbit-spin_var(--d)_linear_infinite]"
              style={{
                ['--d' as string]: `${o.duration}s`,
                animationDirection: o.reverse ? 'reverse' : 'normal',
              }}
            >
              {o.icons.map((Icon, i) => {
                const angle = (i / o.icons.length) * 360;
                return (
                  <div
                    key={i}
                    className="absolute left-1/2 top-1/2"
                    style={{
                      transform: `rotate(${angle}deg) translateX(${o.radius}px) rotate(${-angle}deg)`,
                    }}
                  >
                    <div
                      className="-ml-[18px] -mt-[18px] grid h-9 w-9 place-items-center rounded-xl border border-[#E5E7EB] bg-white text-[#111827] shadow-[0_6px_18px_-8px_rgba(17,24,39,0.28)] motion-safe:animate-[orbit-spin_var(--d)_linear_infinite]"
                      style={{
                        ['--d' as string]: `${o.duration}s`,
                        animationDirection: o.reverse ? 'normal' : 'reverse',
                      }}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <span
          aria-hidden="true"
          className="absolute h-28 w-28 rounded-full bg-[#39C95A]/20 blur-2xl"
        />

        <motion.div
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
          className="relative z-10"
        >
          <Link
            to={ctaTo}
            className="group relative inline-flex h-11 items-center gap-2 rounded-full bg-[#111827] px-6 text-xs sm:text-sm font-semibold text-white shadow-[0_14px_32px_-10px_rgba(17,24,39,0.5)] transition-colors hover:bg-[#1F2937]"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-[#39C95A]/35 motion-safe:animate-ping"
            />
            <Zap className="h-3.5 w-3.5 text-[#39C95A]" aria-hidden="true" />
            <span>{ctaLabel}</span>
            <ArrowRight
              className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </motion.div>
      </div>

      {secondaryLabel && secondaryTo && (
        <Link
          to={secondaryTo}
          className="relative z-10 -mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5563] hover:text-[#111827] transition-colors"
        >
          <span>{secondaryLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

export default OrbitCta;
