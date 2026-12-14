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
        'bg-[#111111] text-white hover:bg-[#1F1F1F] border border-transparent shadow-sm',
      secondary:
        'bg-white text-[#141414] hover:bg-[#F5F5F5] border border-[#E5E5E5] shadow-card',
      outline:
        'bg-white text-[#141414] hover:bg-[#F5F5F5] border border-[#E0E0E0]',
      pill:
        'bg-[#111111] text-white hover:bg-[#1F1F1F] border border-transparent rounded-full shadow-sm',
      ghost: 'bg-transparent text-[#666666] hover:bg-[#F5F5F5] hover:text-[#141414]',
      danger: 'bg-[#EF4444] text-white hover:bg-[#DC2626] border border-transparent',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs font-medium rounded-md',
      md: 'h-9 px-4 text-sm font-medium rounded-lg',
      lg: 'h-10 px-5 text-sm font-semibold rounded-full',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17823E]/40 focus-visible:ring-offset-1 disabled:opacity-50 disabled:pointer-events-none',
          sizes[size],
          variants[variant],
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
