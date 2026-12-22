import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, MessageSquare, Plus, Video } from 'lucide-react';
import { api } from '../../lib/api';
import {
  dayKey,
  formatDay,
  formatTime,
  myTimezone,
  timezoneLabel,
  type Meeting,
} from '../../lib/bookings';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { AgentPanel } from '../../components/bookings/AgentPanel';
import { AvailabilityPanel } from '../../components/bookings/AvailabilityPanel';
import { BookingSwitchCard } from '../../components/bookings/BookingSwitchCard';
import { BookMeetingDialog, useBookingSettings } from '../../components/bookings/BookMeetingDialog';
import { MeetingPeople } from '../../components/bookings/MeetingPeople';
import { MeetingTypesPanel } from '../../components/bookings/MeetingTypesPanel';
import { RemindersPanel } from '../../components/bookings/RemindersPanel';
import { Button } from '../../components/ui/Button';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

const TABS = [
  ['meetings', 'Meetings'],
  ['types', 'Meeting types'],
  ['availability', 'Availability'],
  ['reminders', 'Emails'],
  ['agent', 'AI agent'],
] as const;

function statusOf(m: Meeting) {
  if (m.status === 'CANCELLED') return <Badge variant="danger">Cancelled</Badge>;
  if (m.status === 'NO_SHOW') return <Badge variant="warning">Didn’t show up</Badge>;
  if (m.status === 'PROPOSED') return <Badge variant="warning">Not in a calendar</Badge>;
  if (m.guestResponse === 'declined') return <Badge variant="danger">Guest declined</Badge>;
  if (m.guestResponse === 'accepted') return <Badge variant="success">Guest accepted</Badge>;
  return <Badge variant="success">Booked</Badge>;
}

export function MeetingsPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = TABS.find(([id]) => id === searchParams.get('tab'))?.[0] ?? 'meetings';
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [dialog, setDialog] = useState<{ moving?: Meeting } | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const settings = useBookingSettings();
  const timezone = settings.data?.timezone ?? myTimezone;
  const meetings = useQuery({
    queryKey: ['meetings', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<Meeting[]>('/meetings'),
    enabled: Boolean(activeOrgId),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.post<Meeting>(`/meetings/${id}/cancel`),
    onSuccess: (meeting) => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({
        title: 'Meeting cancelled',
        description:
          meeting.externalEventId && meeting.guestEmail
            ? `Google is emailing ${meeting.guestEmail}.`
            : undefined,
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Not cancelled', description: err.message, variant: 'error' }),
    onSettled: () => setConfirmingId(null),
  });

  const noShow = useMutation({
    mutationFn: (id: string) => api.post(`/meetings/${id}/no-show`),
    onSuccess: () => {
      for (const key of ['meetings', 'dashboard', 'ai-approvals']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      pushToast({ title: 'Marked as didn’t show up', variant: 'success' });
    },
    onError: (err) => pushToast({ title: 'Not saved', description: err.message, variant: 'error' }),
  });

  const isUpcoming = (m: Meeting) => !['CANCELLED', 'NO_SHOW'].includes(m.status) && Date.parse(m.endTime) > Date.now();
  const all = meetings.data ?? [];
  const upcoming = all.filter(isUpcoming);
  const shown = view === 'upcoming' ? upcoming : all.filter((m) => !isUpcoming(m)).reverse();
  const days = new Map<string, Meeting[]>();
  for (const m of shown) {
    const key = dayKey(m.startTime, timezone);
    days.set(key, [...(days.get(key) ?? []), m]);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Bookings</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">Times are in {timezoneLabel(timezone)}.</p>
        </div>
        <Button onClick={() => setDialog({})}>
          <Plus className="h-4 w-4" /> Book meeting
        </Button>
      </div>

      {settings.data ? (
        <BookingSwitchCard settings={settings.data} />
      ) : settings.isError ? (
        <p className="text-xs text-[#B91C1C]">{settings.error.message}</p>
      ) : (
        <Skeleton className="h-20 w-full" />
      )}

      <nav className="flex items-center gap-1.5 overflow-x-auto pb-1" aria-label="Bookings">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setSearchParams(id === 'meetings' ? {} : { tab: id }, { replace: true })}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              tab === id
                ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                : 'bg-white/75 text-[var(--cb-muted,#4c5a65)] border border-[var(--cb-line,rgba(20,32,42,0.09))] hover:bg-white hover:text-[var(--cb-text,#14202a)]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {settings.data && tab === 'types' && <MeetingTypesPanel settings={settings.data} />}
      {settings.data && tab === 'availability' && <AvailabilityPanel settings={settings.data} />}
      {settings.data && tab === 'reminders' && <RemindersPanel settings={settings.data} />}
      {settings.data && tab === 'agent' && <AgentPanel settings={settings.data} />}
      {tab === 'meetings' && (
        <Card className="p-5 space-y-4">
          <div className="inline-flex items-center gap-1 rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] p-1">
            {(['upcoming', 'past'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`h-7 px-3 rounded-full text-xs font-semibold transition-all ${
                  view === v
                    ? 'bg-white text-[var(--cb-text,#14202a)] shadow-sm'
                    : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                }`}
              >
                {v === 'upcoming' ? `Upcoming (${upcoming.length})` : 'Past and cancelled'}
              </button>
            ))}
          </div>
          {meetings.isError ? (
            <p className="text-xs text-[#B91C1C]">{meetings.error.message}</p>
          ) : meetings.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : !shown.length ? (
            <EmptyState
              icon={<Calendar className="h-5 w-5" />}
              title={view === 'upcoming' ? 'No upcoming meetings' : 'Nothing here yet'}
              description={
                view === 'upcoming'
                  ? 'Meetings that you or your customers book appear here.'
                  : 'Finished and cancelled meetings appear here.'
              }
            />
          ) : (
            [...days.entries()].map(([key, list]) => (
              <section key={key} className="space-y-2">
                <h2 className="text-xs font-semibold text-[#6B7280]">
                  {formatDay(list[0].startTime, timezone)}
                </h2>
                <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
                  {list.map((m) => (
                    <div key={m.id} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#111827] break-words">
                            {m.title}
                          </p>
                          <p className="text-xs text-[#6B7280] break-words">
                            {formatTime(m.startTime, timezone)} – {formatTime(m.endTime, timezone)}
                            {m.guestEmail ? ` · ${m.guestEmail}` : ''}
                            {m.reminders?.some((r) => r.startTime === m.startTime)
                              ? ' · Reminder sent'
                              : ''}
                          </p>
                          {m.description && (
                            <p className="text-xs text-[#4B5563] mt-1 break-words">
                              {m.description}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0">{statusOf(m)}</div>
                      </div>
                      {isUpcoming(m) ? (
                        <MeetingPeople meeting={m} />
                      ) : (
                        m.host && (
                          <p className="text-xs text-[#4B5563]">Assigned to {m.host.fullName}</p>
                        )
                      )}
                      <div className="flex flex-wrap gap-2">
                        {m.meetingUrl && isUpcoming(m) && (
                          <a
                            href={m.meetingUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#111827] text-white text-xs font-medium"
                          >
                            <Video className="h-3.5 w-3.5" /> Join
                          </a>
                        )}
                        {m.conversationId && (
                          <Link
                            to={`/app/inbox?conversation=${m.conversationId}`}
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#E5E7EB] text-xs font-medium text-[#111827]"
                          >
                            <MessageSquare className="h-3.5 w-3.5" /> Conversation
                          </Link>
                        )}
                        {!isUpcoming(m) && !['CANCELLED', 'NO_SHOW'].includes(m.status) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={noShow.isPending}
                            onClick={() => noShow.mutate(m.id)}
                          >
                            Didn’t show up
                          </Button>
                        )}
                        {isUpcoming(m) &&
                          (confirmingId === m.id ? (
                            <>
                              <Button
                                size="sm"
                                variant="danger"
                                loading={cancel.isPending}
                                onClick={() => cancel.mutate(m.id)}
                              >
                                Cancel and tell guest
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmingId(null)}
                              >
                                Keep
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setDialog({ moving: m })}
                              >
                                Move
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmingId(m.id)}
                              >
                                Cancel
                              </Button>
                            </>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </Card>
      )}

      {dialog && <BookMeetingDialog moving={dialog.moving} onClose={() => setDialog(null)} />}
    </div>
  );
}
