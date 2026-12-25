import { cn } from '../../lib/cn';

interface BrandLoaderProps {
  fullScreen?: boolean;
  label?: string;
  className?: string;
}

/**
 * Branded lazy-loading indicator centered around the Neqtra AI icon mark.
 * Lightweight and smooth on mobile devices.
 */
export function BrandLoader({ fullScreen = false, label, className }: BrandLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label ?? 'Loading Neqtra AI'}
      className={cn(
        'flex flex-col items-center justify-center gap-3.5 select-none',
        fullScreen
          ? 'fixed inset-0 z-50 h-[100dvh] w-screen bg-well'
          : 'min-h-[60dvh] w-full py-12',
        className
      )}
    >
      <div className="relative flex items-center justify-center h-20 w-20">
        {/* Soft emerald ambient pulse */}
        <span
          aria-hidden="true"
          className="absolute inset-1 rounded-full bg-emerald-500/15 animate-ping"
          style={{ animationDuration: '2s' }}
        />

        {/* Smooth rotating emerald arc ring */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border-2 border-line border-t-emerald-500 border-r-emerald-500/40 animate-spin"
          style={{ animationDuration: '1.1s' }}
        />

        {/* Crisp white center disc with Neqtra AI icon mark */}
        <div className="relative h-14 w-14 rounded-full bg-surface border border-line shadow-[0_8px_24px_rgba(6,24,21,0.08)] flex items-center justify-center p-2.5">
          <img
            src="/neqtra-mark.png"
            alt="Neqtra AI"
            className="h-7 w-auto object-contain animate-pulse"
          />
        </div>
      </div>

      {label && (
        <p className="text-xs font-medium text-ink3 tracking-tight">{label}</p>
      )}
    </div>
  );
}
