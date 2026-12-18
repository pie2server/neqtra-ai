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
          <label htmlFor={inputId} className="block text-xs font-medium text-[#141414]">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={error && inputId ? `${inputId}-error` : hint && inputId ? `${inputId}-hint` : undefined}
          className={cn(
            'block w-full h-10 rounded-lg border bg-white px-3 text-sm text-[#141414] placeholder:text-[#9CA3AF] transition-colors focus:outline-none focus:ring-2 focus:ring-[#141414]/15 focus:border-[#141414]',
            error ? 'border-[#EF4444]' : 'border-[#E5E5E5]',
            className
          )}
          {...props}
        />
        {error && (
          <p id={inputId ? `${inputId}-error` : undefined} role="alert" className="text-xs text-[#EF4444]">
            {error}
          </p>
        )}
        {!error && hint && (
          <p id={inputId ? `${inputId}-hint` : undefined} className="text-xs text-[#666666]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';
