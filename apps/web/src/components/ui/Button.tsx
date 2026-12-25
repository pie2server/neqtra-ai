import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'pill';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...props }, ref) => {
    const variants = {
      primary:
        'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] hover:opacity-90 border border-transparent shadow-sm',
      secondary:
        'bg-surface/85 text-[var(--cb-text,#14202a)] hover:bg-surface border border-[var(--cb-line-2,rgba(20,32,42,0.14))] shadow-[0_2px_8px_-4px_rgba(20,32,42,0.12)]',
      outline:
        'bg-surface/75 text-[var(--cb-text,#14202a)] hover:bg-surface border border-[var(--cb-line-2,rgba(20,32,42,0.14))]',
      pill:
        'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] hover:opacity-90 border border-transparent rounded-full shadow-sm',
      ghost:
        'bg-transparent text-[var(--cb-muted,#4c5a65)] hover:bg-[var(--cb-well,rgba(20,32,42,0.06))] hover:text-[var(--cb-text,#14202a)]',
      danger: 'bg-rose-600 text-white hover:bg-rose-700 border border-transparent shadow-sm',
    };

    const sizes = {
      sm: 'h-8 px-3.5 text-xs font-semibold rounded-full',
      md: 'h-9 px-4 text-sm font-semibold rounded-full',
      lg: 'h-11 px-5 text-sm font-semibold rounded-full',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 transition-all active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cb-primary-soft,#d6e8f5)] focus-visible:ring-offset-1 disabled:opacity-50 disabled:pointer-events-none',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
