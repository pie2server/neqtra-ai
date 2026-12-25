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
        <div className="max-w-3xl mb-14">
          {eyebrow && (
            <p className="eyebrow">
              {eyebrow}
            </p>
          )}
          {title && (
            <h2 className="site-title mt-4">
              {title}
            </h2>
          )}
          {subtitle && (
            <p className="site-lead mt-5">{subtitle}</p>
          )}
        </div>
      )}

      <ul
        className={cn(
          'grid grid-cols-1 gap-px overflow-hidden rounded-3xl border border-line bg-well3',
          columns === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 lg:grid-cols-3'
        )}
      >
        {features.map(({ title: featTitle, description, icon: Icon }, i) => {
          const isTopRow = i < columns;
          return (
            <li
              key={featTitle}
              tabIndex={0}
              className="group/f relative flex flex-col bg-page py-10 outline-none focus-visible:ring-2 focus-visible:ring-leaf-500/50 focus-visible:ring-inset"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/f:opacity-100 group-focus-visible/f:opacity-100',
                  isTopRow ? 'bg-gradient-to-t' : 'bg-gradient-to-b',
                  'from-leaf-50 via-leaf-50/70 to-transparent'
                )}
              />

              <div className="relative z-10 mx-8 mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-well text-ink2 transition-all duration-300 group-hover/f:border-leaf-200 group-hover/f:bg-leaf-50 group-hover/f:text-leaf-600 group-focus-visible/f:border-leaf-200 group-focus-visible/f:bg-leaf-50 group-focus-visible/f:text-leaf-600">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>

              <div className="relative z-10 mb-3 px-8 font-display text-xl font-medium text-ink">
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-well3 transition-all duration-300 group-hover/f:h-7 group-hover/f:bg-leaf-500 group-focus-visible/f:h-7 group-focus-visible/f:bg-leaf-500"
                />
                <span className="inline-block transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/f:translate-x-2 group-focus-visible/f:translate-x-2">
                  {featTitle}
                </span>
              </div>

              <p className="relative z-10 px-8 leading-relaxed text-ink2">
                {description}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
