import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface HoverFeatureItem {
  title: string;
  description: string;
  icon: LucideIcon;
}

export interface HoverFeatureGridProps {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  features: HoverFeatureItem[];
  columns?: 3 | 4;
  className?: string;
}

/**
 * Pure-CSS hairline feature grid adapted from MC²'s Hover Feature Grid.
 * On hover/focus, the cell fills with a directional gradient, the left accent
 * bar grows and illuminates, and the feature title glides right.
 */
export function HoverFeatureGrid({
  eyebrow,
  title,
  subtitle,
  features,
  columns = 3,
  className,
}: HoverFeatureGridProps) {
  return (
    <div className={cn('w-full', className)}>
      {(eyebrow || title || subtitle) && (
        <div className="max-w-2xl mb-12">
          {eyebrow && (
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D]">
              {eyebrow}
            </p>
          )}
          {title && (
            <h2 className="text-2xl md:text-3xl font-display font-bold text-[#171717] mt-2 leading-tight tracking-tight">
              {title}
            </h2>
          )}
          {subtitle && (
            <p className="text-sm text-[#4B5563] mt-3 leading-relaxed">{subtitle}</p>
          )}
        </div>
      )}

      <ul
        className={cn(
          'grid grid-cols-1 gap-px overflow-hidden rounded-3xl border border-[#E5E7EB] bg-[#E5E7EB]',
          columns === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 lg:grid-cols-3'
        )}
      >
        {features.map(({ title: featTitle, description, icon: Icon }, i) => {
          const isTopRow = i < columns;
          return (
            <li
              key={featTitle}
              tabIndex={0}
              className="group/f relative flex flex-col bg-white py-10 outline-none focus-visible:ring-2 focus-visible:ring-[#39C95A]/50 focus-visible:ring-inset"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/f:opacity-100 group-focus-visible/f:opacity-100',
                  isTopRow ? 'bg-gradient-to-t' : 'bg-gradient-to-b',
                  'from-[#EFFAF1] via-[#F7FCF8]/70 to-transparent'
                )}
              />

              <div className="relative z-10 mx-8 mb-5 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F8F9FB] text-[#4B5563] transition-all duration-300 group-hover/f:border-[#C8EED0] group-hover/f:bg-[#EFFAF1] group-hover/f:text-[#2EB34D] group-focus-visible/f:border-[#C8EED0] group-focus-visible/f:bg-[#EFFAF1] group-focus-visible/f:text-[#2EB34D]">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>

              <div className="relative z-10 mb-2 px-8 text-base font-semibold text-[#171717]">
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-[#E5E7EB] transition-all duration-300 group-hover/f:h-7 group-hover/f:bg-[#39C95A] group-focus-visible/f:h-7 group-focus-visible/f:bg-[#39C95A]"
                />
                <span className="inline-block transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/f:translate-x-2 group-focus-visible/f:translate-x-2">
                  {featTitle}
                </span>
              </div>

              <p className="relative z-10 px-8 text-sm leading-relaxed text-[#4B5563]">
                {description}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
