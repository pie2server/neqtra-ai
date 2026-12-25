import React from 'react';
import { cn } from '../../lib/cn';
import { ToggleSwitchGlass } from './toggle-switch-glass';

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'bg-surface/80 backdrop-blur-md border border-[var(--cb-line,rgba(20,32,42,0.09))] rounded-[22px] shadow-[var(--cb-shadow,0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22))]',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Badge({
  variant = 'neutral',
  className,
  title,
  children,
}: {
  variant?: 'neutral' | 'success' | 'warning' | 'danger' | 'brand';
  className?: string;
  title?: string;
  children: React.ReactNode;
}) {
  const styles = {
    neutral:
      'bg-[var(--cb-well,rgba(20,32,42,0.06))] text-[var(--cb-muted,#4c5a65)] border-[var(--cb-line,rgba(20,32,42,0.09))]',
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warning: 'bg-amber-50 text-amber-700 border-amber-200',
    danger: 'bg-red-50 text-red-700 border-red-200',
    brand:
      'bg-[var(--cb-primary-soft,#d6e8f5)] text-[var(--cb-primary-ink,#1d5578)] border-[var(--cb-line,rgba(20,32,42,0.08))]',
  };
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border',
        styles[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-well3/70', className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <div
        className="h-12 w-12 rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] flex items-center justify-center mb-4"
        style={{
          background: 'var(--cb-primary-soft, #d6e8f5)',
          color: 'var(--cb-primary-ink, #1d5578)',
        }}
      >
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">{title}</h3>
      <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-1 max-w-sm leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <ToggleSwitchGlass
      isActive={checked}
      onChange={onChange}
      disabled={disabled}
      ariaLabel={ariaLabel}
      size="sm"
    />
  );
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: Array<{ id: T; label: string; count?: number; icon?: React.ReactNode }>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] border border-[var(--cb-line,rgba(20,32,42,0.08))] p-1',
        className
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all',
              active
                ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-surface/60'
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.2 text-[10px] tabular-nums',
                  active
                    ? 'bg-white/20 text-[var(--cb-on-pill,#f3f7f8)]'
                    : 'bg-surface/80 text-[var(--cb-muted,#4c5a65)]'
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
