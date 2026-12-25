import React, { useId } from 'react';
import { cn } from '../../lib/cn';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, hint, id, ...props }, ref) => {
    const generatedId = useId();
    // Every input gets an id so its label and messages are always associated.
    const inputId = id ?? (props.name ? `${props.name}-${generatedId}` : generatedId);
    return (
      <div className="space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-semibold text-[var(--cb-text,#14202a)]">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={error && inputId ? `${inputId}-error` : hint && inputId ? `${inputId}-hint` : undefined}
          className={cn(
            'block w-full h-9 rounded-xl border bg-surface/85 px-3.5 text-sm text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#64748b)] transition-all focus:bg-surface focus:outline-none focus:ring-2 focus:ring-[var(--cb-primary-soft,#d6e8f5)] focus:border-[var(--cb-primary,#2a6f9a)]',
            error ? 'border-rose-500' : 'border-[var(--cb-line-2,rgba(20,32,42,0.14))]',
            className
          )}
          {...props}
        />
        {error && (
          <p id={inputId ? `${inputId}-error` : undefined} role="alert" className="text-xs text-rose-600">
            {error}
          </p>
        )}
        {!error && hint && (
          <p id={inputId ? `${inputId}-hint` : undefined} className="text-xs text-[var(--cb-muted,#4c5a65)]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';
