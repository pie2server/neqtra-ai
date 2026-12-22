import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Clock, Plus, XCircle, BellRing, UserX, CalendarClock } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton, Tabs } from '../../components/ui/Primitives';
import { Modal } from '../../components/ui/Modal';

interface MeetingDTO {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  timezone: string;
  status: string;
  meetingUrl: string | null;
  externalEventId: string | null;
  lead?: { contact?: { firstName: string; lastName: string | null; email: string } } | null;
}

export function MeetingsPage() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const isRemindersRoute = location.pathname.includes('meeting-reminders');
  const [tab, setTab] = useState<'calendar' | 'reminders'>(isRemindersRoute ? 'reminders' : 'calendar');
  const [reminderFilter, setReminderFilter] = useState<'upcoming' | 'past' | 'cancelled' | 'all'>('upcoming');

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [title, setTitle] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; end: string } | null>(null);

  const [rescheduleTarget, setRescheduleTarget] = useState<MeetingDTO | null>(null);
  const [rescheduleDateTime, setRescheduleDateTime] = useState('');

  const meetingsQuery = useQuery({
    queryKey: ['meetings', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<MeetingDTO[]>('/meetings'),
    enabled: Boolean(activeOrgId),
  });

  const availQuery = useQuery({
    queryKey: ['meetings-availability', activeOrgId, activeWorkspaceId, date],
    queryFn: () =>
      api.get<{ date: string; slots: Array<{ start: string; end: string; available: boolean }> }>(
        `/meetings/availability?date=${date}`
      ),
    enabled: Boolean(activeOrgId),
  });

  const bookMutation = useMutation({
    mutationFn: () =>
      api.post('/meetings', {
        title,
        startTime: selectedSlot!.start,
        endTime: selectedSlot!.end,
        timezone,
      }),
    onSuccess: () => {
      setTitle('');
      setSelectedSlot(null);
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['meetings-availability'] });
      pushToast({
        title: 'Meeting scheduled',
        description: 'Connect Google/Microsoft Calendar in Integrations for automatic external calendar invites.',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({
        title: 'Booking failed',
        description: err instanceof ApiClientError ? err.message : 'Slot unavailable',
        variant: 'error',
      }),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.post(`/meetings/${id}/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['meetings-availability'] });
      pushToast({ title: 'Meeting cancelled', variant: 'default' });
    },
  });

  const noShowMutation = useMutation({
    mutationFn: (id: string) => api.post(`/meetings/${id}/no-show`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      pushToast({ title: 'Marked as no-show', variant: 'warning' });
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: () => {
      const start = new Date(rescheduleDateTime);
      const end = new Date(start.getTime() + 30 * 60 * 1000);
      return api.post(`/meetings/${rescheduleTarget!.id}/reschedule`, {
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        timezone,
      });
    },
    onSuccess: () => {
      setRescheduleTarget(null);
      setRescheduleDateTime('');
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['meetings-availability'] });
      pushToast({ title: 'Meeting rescheduled', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Reschedule failed',
        description: err instanceof ApiClientError ? err.message : 'Slot conflict',
        variant: 'error',
      }),
  });

  const now = Date.now();
  const reminderMeetings = (meetingsQuery.data ?? []).filter((m) => {
    const t = new Date(m.startTime).getTime();
    if (reminderFilter === 'upcoming') {
      return t >= now && m.status !== 'CANCELLED' && m.status !== 'NO_SHOW';
    }
    if (reminderFilter === 'past') return t < now;
    if (reminderFilter === 'cancelled') return m.status === 'CANCELLED' || m.status === 'NO_SHOW';
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#141414]">
            {tab === 'reminders' ? 'Meeting Reminders' : 'Meetings & Calendar'}
          </h1>
          <p className="text-xs text-[#666666] mt-0.5">
            Check live non-overlapping availability, manage bookings, and monitor upcoming meeting reminders.
          </p>
        </div>

        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'calendar', label: 'Calendar & Booking', icon: <Calendar className="h-3.5 w-3.5" /> },
            {
              id: 'reminders',
              label: 'Meeting Reminders',
              count: (meetingsQuery.data ?? []).filter(
                (m) => new Date(m.startTime).getTime() >= now && m.status !== 'CANCELLED'
              ).length,
              icon: <BellRing className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      {tab === 'calendar' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5 p-5 space-y-4 h-fit">
            <h2 className="text-sm font-semibold text-[#141414] flex items-center gap-2">
              <Clock className="h-4 w-4" /> Check Availability &amp; Book
            </h2>
            <p className="text-xs text-[#666666]">
              Times below reflect UTC slots against workspace bookings (or synced Google Calendar when connected). Invitees receive reminders in the selected timezone.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Date (UTC)"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <Input
                label="Invitee / Workspace Timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto">
              {availQuery.data?.slots.map((slot) => {
                const isPicked = selectedSlot?.start === slot.start;
                return (
                  <button
                    key={slot.start}
                    type="button"
                    disabled={!slot.available}
                    onClick={() => setSelectedSlot({ start: slot.start, end: slot.end })}
                    className={`py-1.5 px-2 rounded-md text-xs font-mono border transition-colors ${
                      !slot.available
                        ? 'bg-[#F5F5F5] text-[#6B7280] border-[#E5E5E5] line-through cursor-not-allowed'
                        : isPicked
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : 'bg-white text-[#141414] border-[#E5E5E5] hover:border-[#141414]'
                    }`}
                  >
                    {slot.start.slice(11, 16)}
                  </button>
                );
              })}
            </div>
            <Input
              label="Meeting Title"
              placeholder="Neqtra AI Discovery Demo"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button
              loading={bookMutation.isPending}
              disabled={!title.trim() || !selectedSlot}
              onClick={() => bookMutation.mutate()}
              className="w-full"
            >
              <Plus className="h-3.5 w-3.5" /> Schedule Meeting
            </Button>
          </Card>

          <Card className="lg:col-span-7 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#141414]">Scheduled Meetings</h2>
              <Badge variant="neutral">{meetingsQuery.data?.length ?? 0} total</Badge>
            </div>
            {meetingsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : !meetingsQuery.data?.length ? (
              <EmptyState
                icon={<Calendar className="h-5 w-5" />}
                title="No meetings scheduled"
                description="Select an available slot on the left to schedule a meeting."
              />
            ) : (
              <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                {meetingsQuery.data.map((m) => (
                  <div key={m.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#141414]">{m.title}</p>
                      <p className="text-[11px] text-[#666666] font-mono">
                        {new Date(m.startTime).toUTCString()} ({m.timezone})
                      </p>
                      {m.lead?.contact?.email && (
                        <p className="text-[11px] text-[#17823E] mt-0.5">{m.lead.contact.email}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant={
                          m.status === 'CONFIRMED'
                            ? 'success'
                            : m.status === 'CANCELLED' || m.status === 'NO_SHOW'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {m.status}
                      </Badge>
                      {m.status !== 'CANCELLED' && m.status !== 'NO_SHOW' && (
                        <>
                          <button
                            type="button"
                            title="Reschedule"
                            onClick={() => {
                              setRescheduleTarget(m);
                              setRescheduleDateTime(m.startTime.slice(0, 16));
                            }}
                            className="p-1.5 rounded hover:bg-[#F5F5F5] text-[#666666] hover:text-[#141414]"
                            aria-label="Reschedule meeting"
                          >
                            <CalendarClock className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Mark no-show"
                            onClick={() => noShowMutation.mutate(m.id)}
                            className="p-1.5 rounded hover:bg-amber-50 text-[#666666] hover:text-amber-700"
                            aria-label="Mark no-show"
                          >
                            <UserX className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Cancel meeting"
                            onClick={() => cancelMutation.mutate(m.id)}
                            className="p-1.5 rounded hover:bg-rose-50 text-[#6B7280] hover:text-[#DC2626]"
                            aria-label="Cancel meeting"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              value={reminderFilter}
              onChange={setReminderFilter}
              items={[
                { id: 'upcoming', label: 'Going out next' },
                { id: 'past', label: 'Completed / Past' },
                { id: 'cancelled', label: 'Cancelled & No-Show' },
                { id: 'all', label: 'All' },
              ]}
            />
            <span className="text-xs text-[#666666] tabular-nums">
              {reminderMeetings.length} meeting(s)
            </span>
          </div>

          {meetingsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : reminderMeetings.length === 0 ? (
            <EmptyState
              icon={<BellRing className="h-5 w-5" />}
              title="No meeting reminders in this view"
              description="Reminders appear automatically as meetings are booked from Unified Inbox or Calendar."
            />
          ) : (
            <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
              {reminderMeetings.map((m) => (
                <div key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#141414]">{m.title}</p>
                    <p className="text-[11px] text-[#666666] font-mono mt-0.5">
                      {new Date(m.startTime).toLocaleString()} ({m.timezone})
                    </p>
                  </div>
                  <Badge
                    variant={
                      m.status === 'CONFIRMED'
                        ? 'success'
                        : m.status === 'CANCELLED' || m.status === 'NO_SHOW'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {m.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Modal
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title={`Reschedule: ${rescheduleTarget?.title ?? ''}`}
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setRescheduleTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={rescheduleMutation.isPending}
              disabled={!rescheduleDateTime}
              onClick={() => rescheduleMutation.mutate()}
            >
              Confirm Reschedule
            </Button>
          </>
        }
      >
        <Input
          label="New Start Time (Local)"
          type="datetime-local"
          value={rescheduleDateTime}
          onChange={(e) => setRescheduleDateTime(e.target.value)}
        />
      </Modal>
    </div>
  );
}
