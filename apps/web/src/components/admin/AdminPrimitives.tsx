import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  RefreshCw,
  Search,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { Badge, Card, Skeleton } from '../ui/Primitives';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function AdminBreadcrumbs({
  items,
}: {
  items: Array<{ label: string; to?: string }>;
}) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[var(--cb-muted,#4c5a65)] whitespace-nowrap overflow-hidden">
      {items.map((item, idx) => (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[var(--cb-faint,#5f6d78)]/60 shrink-0" />}
          {item.to && idx < items.length - 1 ? (
            <Link to={item.to} className="hover:text-[var(--cb-text,#14202a)] font-medium transition-colors shrink-0">
              {item.label}
            </Link>
          ) : (
            <span className={cn('truncate', idx === items.length - 1 ? 'font-semibold text-[var(--cb-text,#14202a)]' : '')}>
              {item.label}
            </span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

export function MetricCard({
  label,
  value,
  subtext,
  icon,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  const toneStyles =
    tone === 'danger'
      ? {
          card: 'border-rose-200/80 hover:border-rose-300/90',
          bar: 'bg-rose-500',
          iconBg: 'bg-rose-50/90 text-rose-600 ring-1 ring-rose-100',
          barStyle: undefined as React.CSSProperties | undefined,
          iconStyle: undefined as React.CSSProperties | undefined,
        }
      : tone === 'warning'
        ? {
            card: 'border-amber-200/80 hover:border-amber-300/90',
            bar: 'bg-amber-500',
            iconBg: 'bg-amber-50/90 text-amber-600 ring-1 ring-amber-100',
            barStyle: undefined as React.CSSProperties | undefined,
            iconStyle: undefined as React.CSSProperties | undefined,
          }
        : tone === 'success'
          ? {
              card: 'border-emerald-200/80 hover:border-emerald-300/90',
              bar: 'bg-emerald-500',
              iconBg: 'bg-emerald-50/90 text-emerald-600 ring-1 ring-emerald-100',
              barStyle: undefined as React.CSSProperties | undefined,
              iconStyle: undefined as React.CSSProperties | undefined,
            }
          : {
              card: 'border-[var(--cb-line,rgba(20,32,42,0.09))] hover:border-[var(--cb-line-2,rgba(20,32,42,0.16))]',
              bar: '',
              iconBg: 'ring-1 ring-[var(--cb-line,rgba(20,32,42,0.09))]',
              barStyle: { backgroundColor: 'var(--cb-primary, #2a6f9a)' } as React.CSSProperties | undefined,
              iconStyle: {
                backgroundColor: 'var(--cb-primary-soft, #d6e8f5)',
                color: 'var(--cb-primary-ink, #1d5578)',
              } as React.CSSProperties | undefined,
            };

  return (
    <Card
      className={cn(
        'relative overflow-hidden rounded-[22px] p-4 sm:p-5 bg-white/80 backdrop-blur-md shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)] hover:shadow-[0_1px_0_rgba(255,255,255,0.85)_inset,0_20px_40px_-24px_rgba(28,60,82,0.28)] transition-all duration-200',
        toneStyles.card
      )}
    >
      <span
        className={cn('absolute inset-x-0 top-0 h-[3px] opacity-90', toneStyles.bar)}
        style={toneStyles.barStyle}
      />
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--cb-muted,#4c5a65)] truncate pt-0.5">
          {label}
        </span>
        {icon && (
          <span
            className={cn(
              'h-8 w-8 rounded-xl flex items-center justify-center shrink-0',
              toneStyles.iconBg
            )}
            style={toneStyles.iconStyle}
          >
            {icon}
          </span>
        )}
      </div>
      <div className="mt-2.5 text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--cb-text,#14202a)] tabular-nums leading-none">
        {value}
      </div>
      {subtext && <p className="mt-2 text-[11.5px] text-[var(--cb-faint,#5f6d78)] truncate">{subtext}</p>}
    </Card>
  );
}

export function ChartPanel({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card
      className={cn(
        'rounded-[22px] p-5 bg-white/80 backdrop-blur-md border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)]',
        className
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 mb-4 border-b border-[var(--cb-line,rgba(20,32,42,0.09))]">
        <div className="min-w-0">
          <h3 className="text-[14px] font-display font-bold text-[var(--cb-text,#14202a)] tracking-tight">{title}</h3>
          {subtitle && <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function StatusIndicator({ status }: { status: string | null | undefined }) {
  const s = (status ?? 'UNKNOWN').toUpperCase();
  const variant =
    ['ACTIVE', 'CONNECTED', 'COMPLETED', 'PAID', 'SUCCEEDED', 'RESOLVED', 'HEALTHY'].includes(s)
      ? 'success'
      : ['TRIAL', 'TRIALING', 'PENDING', 'IN_PROGRESS', 'WAITING', 'QUEUED', 'AWAITING_CREDENTIALS'].includes(s)
        ? 'warning'
        : ['SUSPENDED', 'FAILED', 'ERROR', 'EXPIRED', 'BOUNCED', 'CANCELLED', 'PAST_DUE', 'CRITICAL', 'DISABLED', 'REQUIRES_REAUTH'].includes(s)
          ? 'danger'
          : 'neutral';
  const dotColor =
    variant === 'success'
      ? 'bg-emerald-500'
      : variant === 'warning'
        ? 'bg-amber-500'
        : variant === 'danger'
          ? 'bg-rose-500'
          : 'bg-slate-400';
  return (
    <Badge variant={variant} className="inline-flex items-center gap-1.5 font-semibold tracking-wide">
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', dotColor)} />
      {s.replace(/_/g, ' ')}
    </Badge>
  );
}

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search...',
  children,
}: {
  search?: string;
  onSearchChange?: (next: string) => void;
  searchPlaceholder?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-[22px] bg-white/80 backdrop-blur-md border border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.18)]">
      {onSearchChange !== undefined && (
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-[var(--cb-faint,#5f6d78)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search ?? ''}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-9 pl-9 pr-3.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/75 text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#5f6d78)] focus:bg-white focus:outline-none"
          />
        </div>
      )}
      {children}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, idx) => (
        <Skeleton key={idx} className="h-12 w-full rounded-xl" />
      ))}
    </div>
  );
}

export function ErrorState({
  title = 'Failed to load administrative telemetry',
  message,
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="p-6 border-rose-200 bg-rose-50/30">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#111827]">{title}</h3>
            <p className="text-xs text-[#6B7280] mt-1">
              {message || 'Unable to retrieve records from the backend service.'}
            </p>
          </div>
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </Button>
        )}
      </div>
    </Card>
  );
}

export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm Action',
  danger = true,
  requireTypedConfirm,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  requireTypedConfirm?: string;
  loading?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const canConfirm = !requireTypedConfirm || typed.trim() === requireTypedConfirm;

  return (
    <Modal
      open={open}
      onClose={() => {
        setTyped('');
        onClose();
      }}
      title={title}
      description={description}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setTyped('');
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            disabled={!canConfirm}
            onClick={() => {
              onConfirm();
              setTyped('');
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {requireTypedConfirm && (
        <div className="space-y-2">
          <p className="text-xs text-[#4B5563]">
            Type <span className="font-mono font-semibold text-[#111827]">{requireTypedConfirm}</span> to confirm:
          </p>
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs font-mono"
            placeholder={requireTypedConfirm}
          />
        </div>
      )}
    </Modal>
  );
}

export function AuditTimeline({
  events,
}: {
  events: Array<{
    id: string;
    action: string;
    resource: string;
    resourceId?: string | null;
    createdAt: string;
    user?: { email?: string | null; fullName?: string | null } | null;
    details?: unknown;
  }>;
}) {
  const formatted = useMemo(() => events ?? [], [events]);
  if (!formatted.length) {
    return <p className="text-xs text-[var(--cb-muted,#4c5a65)] py-4">No audit events recorded yet.</p>;
  }
  return (
    <div className="divide-y divide-[var(--cb-line,rgba(20,32,42,0.08))]">
      {formatted.map((ev) => (
        <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[11px] font-semibold text-[var(--cb-text,#14202a)]">{ev.action}</span>
              <span className="text-[11px] text-[var(--cb-muted,#4c5a65)]">{ev.resource}</span>
            </div>
            <p className="text-[11px] text-[var(--cb-faint,#5f6d78)] mt-0.5 truncate">
              Actor: {ev.user?.email ?? 'System'}
              {ev.details ? ` · ${JSON.stringify(ev.details).slice(0, 120)}` : ''}
            </p>
          </div>
          <span className="text-[11px] text-[var(--cb-faint,#5f6d78)] shrink-0 inline-flex items-center gap-1 tabular-nums">
            <Clock className="h-3 w-3" />
            {new Date(ev.createdAt).toLocaleString()}
          </span>
        </div>
      ))}
    </div>
  );
}
