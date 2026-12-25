import React from 'react';
import { ArrowDownUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Card, EmptyState, Skeleton } from '../ui/Primitives';
import { ErrorState } from './AdminPrimitives';

export interface AdminColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
}

export function AdminDataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  emptyIcon,
  emptyTitle = 'No matching records',
  emptyDescription = 'Adjust your filters or wait for real platform activity.',
  onRowClick,
  sortBy,
  onSortChange,
  page,
  totalPages,
  total,
  onPageChange,
}: {
  columns: AdminColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyIcon?: React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  onRowClick?: (row: T) => void;
  sortBy?: string;
  onSortChange?: (key: string) => void;
  page?: number;
  totalPages?: number;
  total?: number;
  onPageChange?: (nextPage: number) => void;
}) {
  if (error) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  return (
    <Card className="overflow-hidden w-full max-w-full min-w-0 rounded-[22px] border-[var(--cb-line,rgba(20,32,42,0.09))] bg-surface/80 backdrop-blur-md shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)]">
      <div className="overflow-x-auto w-full">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.04))]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    'px-4 py-3 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--cb-muted,#4c5a65)] whitespace-nowrap',
                    col.align === 'right' && 'text-right'
                  )}
                >
                  {col.sortable && onSortChange ? (
                    <button
                      type="button"
                      onClick={() => onSortChange(col.key)}
                      className="inline-flex items-center gap-1 hover:text-[var(--cb-text,#14202a)] transition-colors"
                    >
                      {col.header}
                      <ArrowDownUp
                        className={cn(
                          'h-3 w-3',
                          sortBy === col.key ? 'text-[var(--cb-primary,#2a6f9a)]' : 'opacity-40'
                        )}
                      />
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--cb-line,rgba(20,32,42,0.07))]">
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  <td colSpan={columns.length} className="px-4 py-3.5">
                    <Skeleton className="h-5 w-full rounded-lg" />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="py-6">
                  <EmptyState
                    icon={emptyIcon ?? <span className="text-xs font-mono">0</span>}
                    title={emptyTitle}
                    description={emptyDescription}
                  />
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    'text-xs text-[var(--cb-text,#14202a)] transition-colors hover:bg-surface/70',
                    onRowClick && 'cursor-pointer'
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cn('px-4 py-3.5 align-middle', col.align === 'right' && 'text-right')}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {page !== undefined && totalPages !== undefined && onPageChange && (
        <TablePager page={page} totalPages={totalPages} total={total} onPageChange={onPageChange} />
      )}
    </Card>
  );
}

export function TablePager({
  page,
  totalPages,
  total,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total?: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="px-4 py-3 border-t border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.035))] flex items-center justify-between text-xs text-[var(--cb-muted,#4c5a65)]">
      <span className="font-medium">
        Page <strong className="text-[var(--cb-text,#14202a)]">{page}</strong> of {totalPages}
        {typeof total === 'number' ? ` · ${total} total` : ''}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="p-1.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/90 disabled:opacity-40 hover:bg-surface transition-colors"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Next page"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="p-1.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/90 disabled:opacity-40 hover:bg-surface transition-colors"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
