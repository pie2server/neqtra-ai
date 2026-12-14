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
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#6B7280] whitespace-nowrap overflow-hidden">
      {items.map((item, idx) => (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />}
          {item.to && idx < items.length - 1 ? (
            <Link to={item.to} className="hover:text-[#141414] transition-colors shrink-0">
              {item.label}
            </Link>
          ) : (
            <span className={cn('truncate', idx === items.length - 1 ? 'font-medium text-[#141414]' : '')}>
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
  const toneBorder =
    tone === 'danger'
      ? 'border-rose-200'
      : tone === 'warning'
        ? 'border-amber-200'
        : tone === 'success'
          ? 'border-emerald-200'
          : 'border-[#E5E5E5]';
  return (
    <Card className={cn('p-4', toneBorder)}>
      <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
        <span className="font-medium truncate">{label}</span>
        {icon && <span className="text-[#4B5563] shrink-0">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-bold text-[#141414] tabular-nums kpi-serif">{value}</div>
      {subtext && <p className="mt-1 text-[11px] text-[#6B7280] truncate">{subtext}</p>}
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
    <Card className={cn('p-5', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#141414]">{title}</h3>
          {subtitle && <p className="text-xs text-[#6B7280] mt-0.5">{subtitle}</p>}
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
  return <Badge variant={variant}>{s.replace(/_/g, ' ')}</Badge>;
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
    <div className="flex flex-wrap items-center gap-2.5">
      {onSearchChange !== undefined && (
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search ?? ''}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#E5E5E5] bg-white text-xs text-[#141414] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#17823E]/25"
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
            <h3 className="text-sm font-semibold text-[#141414]">{title}</h3>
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
            Type <span className="font-mono font-semibold text-[#141414]">{requireTypedConfirm}</span> to confirm:
          </p>
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-[#E5E5E5] text-xs font-mono"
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
    return <p className="text-xs text-[#6B7280] py-4">No audit events recorded yet.</p>;
  }
  return (
    <div className="divide-y divide-[#F0F0F0]">
      {formatted.map((ev) => (
        <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[11px] font-semibold text-[#141414]">{ev.action}</span>
              <span className="text-[11px] text-[#6B7280]">{ev.resource}</span>
            </div>
            <p className="text-[11px] text-[#6B7280] mt-0.5 truncate">
              Actor: {ev.user?.email ?? 'System'}
              {ev.details ? ` · ${JSON.stringify(ev.details).slice(0, 120)}` : ''}
            </p>
          </div>
          <span className="text-[11px] text-[#9CA3AF] shrink-0 inline-flex items-center gap-1 tabular-nums">
            <Clock className="h-3 w-3" />
            {new Date(ev.createdAt).toLocaleString()}
          </span>
        </div>
      ))}
    </div>
  );
}
