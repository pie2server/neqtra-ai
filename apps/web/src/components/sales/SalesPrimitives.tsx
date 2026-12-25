import React, { useState } from 'react';
import { DialogOverlay } from '../ui/Modal';
import { Search, Clock, Plus, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Badge } from '../ui/Primitives';
import { Button } from '../ui/Button';

export function ContactAvatar({
  firstName,
  lastName,
  size = 'md',
}: {
  firstName: string;
  lastName?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials = `${firstName?.charAt(0) ?? ''}${lastName?.charAt(0) ?? ''}`.toUpperCase() || '?';
  const sizes = {
    sm: 'h-7 w-7 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-11 w-11 text-sm',
  };
  return (
    <div
      className={cn(
        'rounded-full bg-strong text-white font-semibold flex items-center justify-center shrink-0',
        sizes[size]
      )}
    >
      {initials}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toUpperCase();
  const variant =
    normalized === 'WON' || normalized === 'RESOLVED' || normalized === 'CONNECTED'
      ? 'success'
      : normalized === 'LOST' || normalized === 'UNSUBSCRIBE' || normalized === 'FAILED'
        ? 'danger'
        : normalized === 'PENDING' ||
            normalized === 'WAITING_FOR_TEAM' ||
            normalized === 'FOLLOW_UP_REQUIRED'
          ? 'warning'
          : normalized === 'OPEN' || normalized === 'QUALIFIED' || normalized === 'MEETING BOOKED'
            ? 'brand'
            : 'neutral';

  return <Badge variant={variant}>{status.replace(/_/g, ' ')}</Badge>;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="h-3.5 w-3.5 text-ink4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder.replace(/\.+$/, '')}
        className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink4 focus:outline-none focus:border-blue-600"
      />
    </div>
  );
}

export function FilterDropdown({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ label: string; value: string }>;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink2 focus:outline-none focus:border-blue-600"
    >
      <option value="">{label}: All</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function UserAssignmentDropdown({
  value,
  onChange,
  members,
  disabled,
}: {
  value: string | null;
  onChange: (userId: string | null) => void;
  members: Array<{ user: { id: string; fullName: string; email: string } }>;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label="Assign team member"
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
      className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink focus:outline-none focus:border-blue-600 disabled:opacity-50"
    >
      <option value="">Unassigned</option>
      {members.map((m) => (
        <option key={m.user.id} value={m.user.id}>
          {m.user.fullName}
        </option>
      ))}
    </select>
  );
}

export function TagSelector({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (nextTags: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  const addTag = () => {
    const clean = draft.trim();
    if (!clean || tags.includes(clean)) return;
    onChange([...tags, clean]);
    setDraft('');
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-well2 border border-line text-[11px] text-ink2"
          >
            {tag}
            <button
              type="button"
              onClick={() => onChange(tags.filter((t) => t !== tag))}
              className="text-ink4 hover:text-ink"
              aria-label={`Remove tag ${tag}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTag();
            }
          }}
          placeholder="Add tag..."
          aria-label="Add tag"
          className="h-7 flex-1 rounded-md border border-line px-2 text-xs focus:outline-none focus:border-blue-600"
        />
        <Button type="button" size="sm" variant="secondary" onClick={addTag} className="h-7 px-2">
          <Plus className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

export interface ActivityEventDTO {
  id: string;
  eventType: string;
  title: string;
  description?: string | null;
  createdAt: string;
  actor?: { fullName: string } | null;
}

export function ActivityTimeline({ events }: { events: ActivityEventDTO[] }) {
  if (!events.length) {
    return <p className="text-xs text-ink3 py-4 text-center">No activity recorded yet.</p>;
  }

  return (
    <ol className="space-y-3 relative before:absolute before:left-2 before:top-2 before:bottom-2 before:w-px before:bg-well3">
      {events.map((ev) => (
        <li key={ev.id} className="pl-6 relative">
          <span className="h-4 w-4 rounded-full bg-surface border-2 border-strong absolute left-0 top-0.5 flex items-center justify-center" />
          <p className="text-xs font-medium text-ink">{ev.title}</p>
          {ev.description && (
            <p className="text-[11px] text-ink2 mt-0.5 leading-snug">{ev.description}</p>
          )}
          <p className="text-[10px] text-ink4 mt-1 flex items-center gap-1">
            <Clock className="h-2.5 w-2.5" />
            {ev.actor ? `${ev.actor.fullName} · ` : ''}
            {new Date(ev.createdAt).toLocaleString()}
          </p>
        </li>
      ))}
    </ol>
  );
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <DialogOverlay onClose={onCancel} className="fixed inset-0 z-50 bg-[#060814]/35 flex items-center justify-center p-4">
      <div
        className="w-full max-w-sm bg-surface border border-line rounded-xl shadow-elevated p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <p className="text-xs text-ink3 mt-1 leading-relaxed">{description}</p>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </DialogOverlay>
  );
}

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  empty,
}: {
  columns: Array<{
    key: string;
    header: string;
    className?: string;
    render: (row: T) => React.ReactNode;
  }>;
  rows: T[];
  empty: React.ReactNode;
}) {
  if (!rows.length) return <>{empty}</>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-line bg-well">
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  'py-2.5 px-3.5 text-[11px] font-semibold uppercase tracking-wider text-ink3 whitespace-nowrap',
                  col.className
                )}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-surface">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-well transition-colors">
              {columns.map((col) => (
                <td key={col.key} className={cn('py-3 px-3.5 text-xs text-ink', col.className)}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
