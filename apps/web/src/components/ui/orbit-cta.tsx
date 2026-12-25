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
  { radius: 125, duration: 28, icons: [Mail, Calendar, MessageCircle] },
  { radius: 205, duration: 40, icons: [Bot, Users, PhoneCall, Workflow], reverse: true },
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
        'relative isolate flex w-full flex-col items-center overflow-hidden px-6 pt-28 pb-14 text-center',
        className
      )}
    >
      <div aria-hidden="true" className="site-floor absolute inset-0 -z-10" />

      <motion.h2
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="site-title relative z-10 max-w-3xl"
      >
        {title}
      </motion.h2>

      <motion.p
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        className="site-lead relative z-10 mt-5 max-w-xl"
      >
        {description}
      </motion.p>

      <div
        className="relative mt-10 grid h-[440px] w-full max-w-[480px] place-items-center"
        style={{
          WebkitMaskImage: 'linear-gradient(to bottom, black 64%, transparent)',
          maskImage: 'linear-gradient(to bottom, black 64%, transparent)',
        }}
      >
        {orbits.map((o) => (
          <div
            key={o.radius}
            className="absolute rounded-full border border-line2"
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
                      className="-ml-[22px] -mt-[22px] grid h-11 w-11 place-items-center rounded-xl border border-line bg-surface text-ink motion-safe:animate-[orbit-spin_var(--d)_linear_infinite]"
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
          className="absolute h-44 w-72 rounded-full bg-strong/40 blur-3xl"
        />

        <motion.div
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
          className="relative z-10"
        >
          <Link
            to={ctaTo}
            className="btn-go relative min-h-[3.25rem] px-8 text-base"
          >
            <Zap className="h-3.5 w-3.5 text-leaf-500" aria-hidden="true" />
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
          className="relative z-10 -mt-3 inline-flex items-center gap-1.5 font-medium text-ink2 hover:text-ink transition-colors"
        >
          <span>{secondaryLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

export default OrbitCta;
