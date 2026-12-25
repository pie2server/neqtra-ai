import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CalendarCheck,
  CheckCheck,
  Mail,
  PhoneIncoming,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';
import { Button } from '../../components/ui/Button';
import { Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

const ICONS: Record<string, typeof Bell> = {
  EMAIL: Mail,
  CALL: PhoneIncoming,
  APPROVAL: Sparkles,
  MEETING: CalendarCheck,
  TEAM: Users,
  WORKFLOW_ALERT: Workflow,
  PROBLEM: AlertTriangle,
};

export function NotificationsPage() {
  const { query, items, unread, readAll, open } = useNotifications();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const shown = onlyUnread ? unread : items;

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Notifications</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            <Link to="/app/phone" className="font-medium text-[#2563EB] hover:underline">
              Choose what also reaches your phone or computer
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#F3F4F6] p-0.5 text-xs">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={onlyUnread === value}
                onClick={() => setOnlyUnread(value)}
                className={`px-3 py-1.5 rounded-lg font-medium ${
                  onlyUnread === value ? 'bg-white text-[#111827] shadow-sm' : 'text-[#6B7280]'
                }`}
              >
                {value ? `Unread${unread.length ? ` (${unread.length})` : ''}` : 'All'}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={!unread.length}
            loading={readAll.isPending}
            onClick={() => readAll.mutate()}
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        {query.isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-12 w-full" />
          </div>
        ) : query.isError && !query.data ? (
          <div className="p-6 space-y-3">
            <p className="text-sm text-[#B91C1C]">
              Could not load your notifications. {query.error.message}
            </p>
            <Button size="sm" variant="secondary" onClick={() => query.refetch()}>
              Try again
            </Button>
          </div>
        ) : !shown.length ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title="All caught up"
            description="Approvals, bookings, work assigned to you and problems appear here."
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {shown.map((n) => {
              const Icon = ICONS[n.type] ?? Bell;
              const problem = n.type === 'PROBLEM';
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => open(n)}
                  className={`w-full text-left p-4 flex items-start gap-3 hover:bg-[#F8F9FB] ${
                    n.readAt ? 'bg-white' : 'bg-[#EFF6FF]/40'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 mt-0.5 shrink-0 ${problem ? 'text-[#DC2626]' : 'text-[#6B7280]'}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[#111827] break-words">
                      {n.title}
                    </span>
                    <span className="block text-xs text-[#4B5563] mt-0.5 line-clamp-3 whitespace-pre-line break-words">
                      {n.body}
                    </span>
                    <span className="block text-[11px] text-[#6B7280] mt-1">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                  </span>
                  {!n.readAt && (
                    <span
                      className="h-2 w-2 mt-1.5 rounded-full bg-[#2563EB] shrink-0"
                      role="img"
                      aria-label="Unread"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
