import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface LogoMarqueeItem {
  name: string;
  icon?: LucideIcon;
  renderIcon?: ReactNode;
}

export interface LogoMarqueeProps {
  title?: string;
  logos: LogoMarqueeItem[];
  duration?: number;
  grayscaleOnRest?: boolean;
  className?: string;
}

/**
 * Infinite horizontal logo marquee adapted from MC²'s Logo Marquee.
 * Seamlessly duplicates items, fades edges with a CSS mask, pauses on hover,
 * and respects prefers-reduced-motion.
 */
export function LogoMarquee({
  title,
  logos,
  duration = 28,
  grayscaleOnRest = true,
  className,
}: LogoMarqueeProps) {
  return (
    <div className={cn('lm-root w-full', className)}>
      {title && (
        <p className="text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-[#9CA3AF] mb-3">
          {title}
        </p>
      )}
      <div
        className="overflow-hidden"
        style={{
          WebkitMaskImage: 'linear-gradient(90deg, transparent, black 12%, black 88%, transparent)',
          maskImage: 'linear-gradient(90deg, transparent, black 12%, black 88%, transparent)',
        }}
      >
        <ul
          className="lm-track flex w-max items-center"
          style={{ animationDuration: `${duration}s` }}
        >
          {[...logos, ...logos].map((item, i) => {
            const Icon = item.icon;
            return (
              <li
                key={`${item.name}-${i}`}
                aria-hidden={i >= logos.length}
                className={cn(
                  'flex items-center gap-2 px-6 sm:px-8 text-sm font-medium text-[#4B5563] transition-all duration-300 hover:text-[#111827]',
                  grayscaleOnRest && 'opacity-75 grayscale hover:opacity-100 hover:grayscale-0'
                )}
              >
                {item.renderIcon
                  ? item.renderIcon
                  : Icon && <Icon className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
                <span className="whitespace-nowrap tracking-tight">{item.name}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export default LogoMarquee;
