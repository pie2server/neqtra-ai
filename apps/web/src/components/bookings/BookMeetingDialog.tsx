import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../../lib/api';
import {
  dayKey,
  formatDay,
  formatTime,
  myTimezone,
  timezoneLabel,
  type BookingSettings,
  type Meeting,
} from '../../lib/bookings';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Card, Skeleton } from '../ui/Primitives';
import { HostSelect } from './HostSelect';
import { TimeGrid } from './SlotPicker';

export function useBookingSettings() {
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  return useQuery({
    queryKey: ['booking-settings', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<BookingSettings>(`/meetings/settings?timezone=${encodeURIComponent(myTimezone)}`),
    enabled: Boolean(activeOrgId),
  });
}

interface Props {
  onClose: () => void;
  guest?: { name: string; email: string };
  conversationId?: string;
  /** Moves this meeting instead of booking a new one. */
  moving?: Meeting;
}

export function BookMeetingDialog({ onClose, guest, conversationId, moving }: Props) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const { data: settings } = useBookingSettings();
  const timezone = settings?.timezone ?? myTimezone;

  const [title, setTitle] = useState<string | null>(null);
  const [email, setEmail] = useState(guest?.email ?? '');
  const [name, setName] = useState(guest?.name ?? '');
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [chosenLength, setChosenLength] = useState<number | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const type = settings?.types.find((t) => t.id === typeId) ?? settings?.types[0];
  const [slot, setSlot] = useState<string | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);

  const date = chosenDate ?? dayKey(moving?.startTime ?? new Date().toISOString(), timezone);
  const minutes = moving
    ? (Date.parse(moving.endTime) - Date.parse(moving.startTime)) / 60_000
    : (chosenLength ?? type?.durationMin ?? 30);
  const fullTitle = title ?? `${type?.name ?? 'Meeting'}${guest ? `: ${guest.name}` : ''}`;

  const params = new URLSearchParams({
    date,
    durationMin: String(minutes),
    ...(moving ? { meetingId: moving.id } : {}),
  });
  const availability = useQuery({
    queryKey: ['meetings', 'availability', params.toString()],
    queryFn: () =>
      api.get<{ slots: Array<{ start: string; available: boolean }> }>(
        `/meetings/availability?${params}`
      ),
    enabled: Boolean(settings) && Boolean(date),
    retry: false,
  });
  const free = availability.data?.slots.filter((s) => s.available).map((s) => s.start) ?? [];

  const save = useMutation({
    mutationFn: () =>
      moving
        ? api.post<Meeting>(`/meetings/${moving.id}/reschedule`, { startTime: slot })
        : api.post<Meeting>('/meetings', {
            title: fullTitle,
            startTime: slot,
            endTime: new Date(Date.parse(slot!) + minutes * 60_000).toISOString(),
            timezone,
            ...(email ? { guestEmail: email, guestName: name || undefined } : {}),
            conversationId,
            meetingTypeId: type?.id,
            ...(hostId ? { hostId } : {}),
          }),
    onSuccess: (meeting) => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      const invited = meeting.status === 'CONFIRMED' && meeting.guestEmail;
      pushToast({
        title: moving ? 'Meeting moved' : 'Meeting booked',
        description: invited
          ? meeting.detailsSentAt && !moving
            ? `The link and contact person were emailed to ${meeting.guestEmail}.`
            : `Google is emailing ${meeting.guestEmail}.`
          : meeting.status === 'PROPOSED'
            ? 'Saved here only. Connect Google Calendar to send invitations.'
            : undefined,
        variant: 'success',
      });
      onClose();
    },
    onError: (err) => {
      setSlot(null);
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      pushToast({ title: 'Not booked', description: err.message, variant: 'error' });
    },
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={moving ? 'Move meeting' : 'Book meeting'}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <Card className="w-full max-w-md max-h-full overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#111827] truncate">
            {moving ? `Move ${moving.title}` : 'Book meeting'}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="text-[#6B7280]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!moving && (
          <>
            {(settings?.types.length ?? 0) > 1 && (
              <label className="block space-y-1.5 text-xs font-medium text-[#374151]">
                <span>Meeting type</span>
                <select
                  value={type?.id}
                  onChange={(e) => {
                    setTypeId(e.target.value);
                    setChosenLength(null);
                    setSlot(null);
                  }}
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm font-normal"
                >
                  {settings?.types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Input label="Title" value={fullTitle} onChange={(e) => setTitle(e.target.value)} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Guest email"
                type="email"
                placeholder="Optional"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Input
                label="Guest name"
                placeholder="Optional"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <HostSelect value={hostId} automatic="Choose automatically" onChange={setHostId} />
          </>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Date"
            type="date"
            min={dayKey(new Date().toISOString(), timezone)}
            value={date}
            autoFocus
            onChange={(e) => {
              setChosenDate(e.target.value);
              setSlot(null);
            }}
          />
          {!moving && (
            <div className="space-y-1.5">
              <label htmlFor="meeting-length" className="block text-xs font-medium text-[#374151]">
                Length
              </label>
              <select
                id="meeting-length"
                value={minutes}
                onChange={(e) => {
                  setChosenLength(Number(e.target.value));
                  setSlot(null);
                }}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm"
              >
                {[...new Set([...LENGTHS, minutes])].map((m) => (
                  <option key={m} value={m}>
                    {m} minutes
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {availability.isError ? (
          <p className="text-xs text-[#B91C1C]">{availability.error.message}</p>
        ) : !availability.data ? (
          <Skeleton className="h-24 w-full" />
        ) : free.length ? (
          <TimeGrid slots={free} timezone={timezone} value={slot} onChange={setSlot} />
        ) : (
          <p className="text-xs text-[#6B7280] py-4 text-center">
            No free times on this day within your booking hours.
          </p>
        )}
        <p className="text-[11px] text-[#6B7280]">
          Times are in {timezoneLabel(timezone)}.
          {settings && !settings.calendar
            ? ' Google Calendar isn’t connected, so no invitation will be sent.'
            : ''}
        </p>

        <Button
          className="w-full"
          disabled={!slot || fullTitle.trim().length < 2}
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {slot
            ? `${moving ? 'Move to' : 'Book'} ${formatDay(slot, timezone)}, ${formatTime(slot, timezone)}`
            : 'Choose a time'}
        </Button>
      </Card>
    </div>
  );
}

export const LENGTHS = [15, 30, 45, 60, 90, 120];
