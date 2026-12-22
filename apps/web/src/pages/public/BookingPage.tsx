import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarX, Clock, Globe, Video } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { formatDay, formatTime, myTimezone, timezoneLabel, timezones } from '../../lib/bookings';
import { SlotPicker } from '../../components/bookings/SlotPicker';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card, Skeleton } from '../../components/ui/Primitives';

interface GuestMeetingType {
  slug: string;
  name: string;
  description: string | null;
  durationMin: number;
}

interface GuestMeeting {
  title: string;
  startTime: string;
  endTime: string;
  status: string;
  meetingUrl: string | null;
  guestEmail: string | null;
  contact: { fullName: string; jobTitle: string | null; email: string; phone: string | null } | null;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-[#F8F9FB] flex justify-center px-4 py-8 sm:py-16">
      <Card className="w-full max-w-lg h-fit p-5 sm:p-7 space-y-6">{children}</Card>
    </main>
  );
}

function Unavailable({ error }: { error: Error }) {
  const missing = error instanceof ApiClientError && error.status === 404;
  return (
    <Shell>
      <div className="text-center py-8 space-y-2">
        <CalendarX className="h-6 w-6 mx-auto text-[#6B7280]" />
        <h1 className="text-base font-semibold text-[#111827]">
          {missing ? 'This page isn’t available' : 'Something went wrong'}
        </h1>
        <p className="text-sm text-[#6B7280]">
          {missing ? 'Please check the link, or ask for a new one.' : error.message}
        </p>
      </div>
    </Shell>
  );
}

function TimezoneSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-[#4B5563]">
      <Globe className="h-3.5 w-3.5 shrink-0" />
      <span className="sr-only">Time zone</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent py-1"
      >
        {timezones(value).map((tz) => (
          <option key={tz} value={tz}>
            {timezoneLabel(tz)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Slots({
  path,
  timezone,
  value,
  onChange,
}: {
  path: string;
  timezone: string;
  value: string | null;
  onChange: (slot: string | null) => void;
}) {
  const slots = useQuery({
    queryKey: ['guest-slots', path],
    queryFn: () => api.get<string[]>(`/public/booking/${path}/slots`),
    retry: false,
    staleTime: 60_000,
  });
  if (slots.isError) return <p className="text-sm text-[#B91C1C]">{slots.error.message}</p>;
  if (!slots.data) return <Skeleton className="h-48 w-full" />;
  return <SlotPicker slots={slots.data} timezone={timezone} value={value} onChange={onChange} />;
}

function MeetingTime({ meeting, timezone }: { meeting: GuestMeeting; timezone: string }) {
  return (
    <div className="rounded-lg border border-[#E5E7EB] p-4 space-y-1">
      <p className="text-sm font-semibold text-[#111827] break-words">{meeting.title}</p>
      <p className="text-sm text-[#4B5563]">
        {formatDay(meeting.startTime, timezone)}, {formatTime(meeting.startTime, timezone)} –{' '}
        {formatTime(meeting.endTime, timezone)}
      </p>
      <p className="text-xs text-[#6B7280]">{timezoneLabel(timezone)}</p>
      {meeting.meetingUrl && meeting.status !== 'CANCELLED' && (
        <a
          href={meeting.meetingUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#2563EB] hover:underline pt-1"
        >
          <Video className="h-4 w-4" /> Join the video call
        </a>
      )}
      {meeting.contact && meeting.status !== 'CANCELLED' && (
        <div className="pt-3 mt-2 border-t border-[#E5E7EB] text-sm text-[#4B5563] break-words">
          <p className="text-xs text-[#6B7280]">You will speak with</p>
          <p className="font-medium text-[#111827]">
            {[meeting.contact.fullName, meeting.contact.jobTitle].filter(Boolean).join(', ')}
          </p>
          <a href={`mailto:${meeting.contact.email}`} className="block hover:underline">
            {meeting.contact.email}
          </a>
          {meeting.contact.phone && (
            <a href={`tel:${meeting.contact.phone}`} className="block hover:underline">
              {meeting.contact.phone}
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/** Where customers book a time. Needs no account. */
export function BookingPage() {
  const params = useParams();
  const slug = encodeURIComponent(params.slug ?? '');
  const queryClient = useQueryClient();
  const [timezone, setTimezone] = useState(myTimezone);
  const [slot, setSlot] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', notes: '' });

  const page = useQuery({
    queryKey: ['booking-page', slug],
    queryFn: () =>
      api.get<{ host: string; types: GuestMeetingType[] }>(`/public/booking/${slug}`),
    retry: false,
  });
  const types = page.data?.types ?? [];
  const type = params.type
    ? types.find((t) => t.slug === params.type)
    : types.length === 1
      ? types[0]
      : undefined;
  const path = `${slug}/${type?.slug}`;
  const book = useMutation({
    mutationFn: () =>
      api.post<GuestMeeting & { manageToken: string }>(`/public/booking/${path}`, {
        ...form,
        startTime: slot,
        timezone,
      }),
    onError: (err) => {
      if (err instanceof ApiClientError && err.status === 409) {
        setSlot(null);
        queryClient.invalidateQueries({ queryKey: ['guest-slots', path] });
      }
    },
  });

  if (page.isError) return <Unavailable error={page.error} />;
  if (!page.data) {
    return (
      <Shell>
        <Skeleton className="h-64 w-full" />
      </Shell>
    );
  }

  if (book.data) {
    return (
      <Shell>
        <div className="space-y-1">
          <CalendarCheck className="h-6 w-6 text-[#059669]" />
          <h1 className="text-lg font-display font-bold text-[#111827]">You’re booked</h1>
          <p className="text-sm text-[#6B7280]">
            An invitation is on its way to {book.data.guestEmail}.
          </p>
        </div>
        <MeetingTime meeting={book.data} timezone={timezone} />
        <Link
          to={`/book/manage/${book.data.manageToken}`}
          className="text-sm font-medium text-[#2563EB] hover:underline"
        >
          Change or cancel
        </Link>
      </Shell>
    );
  }

  if (!type) {
    return (
      <Shell>
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#6B7280]">{page.data.host}</p>
          <h1 className="text-lg font-display font-bold text-[#111827]">
            {types.length ? 'What would you like to book?' : 'Nothing to book right now'}
          </h1>
        </div>
        <div className="space-y-2">
          {types.map((t) => (
            <Link
              key={t.slug}
              to={`/book/${slug}/${t.slug}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] p-4 hover:border-[#111827]"
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[#111827] break-words">
                  {t.name}
                </span>
                {t.description && (
                  <span className="block text-xs text-[#6B7280] break-words">{t.description}</span>
                )}
              </span>
              <span className="text-xs text-[#6B7280] shrink-0">{t.durationMin} min</span>
            </Link>
          ))}
        </div>
      </Shell>
    );
  }

  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  return (
    <Shell>
      <div className="space-y-1">
        <p className="text-xs font-medium text-[#6B7280]">{page.data.host}</p>
        <h1 className="text-lg font-display font-bold text-[#111827]">{type.name}</h1>
        <p className="flex items-center gap-1.5 text-xs text-[#6B7280]">
          <Clock className="h-3.5 w-3.5" /> {type.durationMin} minutes, Google Meet
        </p>
        {type.description && (
          <p className="text-sm text-[#4B5563] pt-1 whitespace-pre-line">{type.description}</p>
        )}
        {types.length > 1 && (
          <Link
            to={`/book/${slug}`}
            onClick={() => setSlot(null)}
            className="inline-block text-xs font-medium text-[#2563EB] hover:underline pt-1"
          >
            Choose another meeting
          </Link>
        )}
      </div>
      <div className="space-y-3">
        <TimezoneSelect value={timezone} onChange={setTimezone} />
        <Slots path={path} timezone={timezone} value={slot} onChange={setSlot} />
      </div>
      {slot && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            book.mutate();
          }}
        >
          <Input
            label="Your name"
            required
            maxLength={100}
            autoComplete="name"
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
          />
          <Input
            label="Your email"
            type="email"
            required
            autoComplete="email"
            value={form.email}
            onChange={(e) => set({ email: e.target.value })}
          />
          <label className="block space-y-1.5 text-xs font-medium text-[#374151]">
            <span>What would you like to talk about?</span>
            <textarea
              rows={3}
              maxLength={1000}
              placeholder="Optional"
              value={form.notes}
              onChange={(e) => set({ notes: e.target.value })}
              className="block w-full rounded-lg border border-[#E5E7EB] p-3 text-sm font-normal"
            />
          </label>
          <Button type="submit" size="lg" className="w-full h-auto min-h-11 py-2" loading={book.isPending}>
            Book {formatDay(slot, timezone)}, {formatTime(slot, timezone)}
          </Button>
        </form>
      )}
      {book.isError && (
        <p role="alert" className="text-sm text-[#B91C1C]">
          {book.error.message}
        </p>
      )}
    </Shell>
  );
}

/** Where a guest moves or cancels their meeting, using their private link. */
export function ManageBookingPage() {
  const path = `manage/${encodeURIComponent(useParams().token ?? '')}`;
  const queryClient = useQueryClient();
  const [timezone, setTimezone] = useState(myTimezone);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [slot, setSlot] = useState<string | null>(null);

  const meeting = useQuery({
    queryKey: ['guest-meeting', path],
    queryFn: () => api.get<GuestMeeting & { host: string }>(`/public/booking/${path}`),
    retry: false,
  });
  const change = useMutation({
    mutationFn: () =>
      mode === 'move'
        ? api.post(`/public/booking/${path}/reschedule`, { startTime: slot })
        : api.post(`/public/booking/${path}/cancel`),
    onSuccess: () => setMode('view'),
    onSettled: () => {
      setSlot(null);
      queryClient.invalidateQueries({ queryKey: ['guest-meeting', path] });
      queryClient.invalidateQueries({ queryKey: ['guest-slots', path] });
    },
  });

  if (meeting.isError) return <Unavailable error={meeting.error} />;
  if (!meeting.data) {
    return (
      <Shell>
        <Skeleton className="h-48 w-full" />
      </Shell>
    );
  }
  const cancelled = meeting.data.status === 'CANCELLED';
  const over = Date.parse(meeting.data.endTime) <= Date.now();
  const open = (next: typeof mode) => {
    change.reset();
    setSlot(null);
    setMode(next);
  };

  return (
    <Shell>
      <div className="space-y-1">
        <p className="text-xs font-medium text-[#6B7280]">{meeting.data.host}</p>
        <h1 className="text-lg font-display font-bold text-[#111827]">
          {cancelled ? 'This meeting is cancelled' : over ? 'This meeting is over' : 'Your meeting'}
        </h1>
        {change.isSuccess && !cancelled && (
          <p role="status" className="text-sm text-[#047857]">
            Moved. An updated invitation is on its way.
          </p>
        )}
      </div>
      <MeetingTime meeting={meeting.data} timezone={timezone} />
      {!cancelled && !over && mode === 'view' && (
        <div className="flex gap-2">
          <Button onClick={() => open('move')}>Change time</Button>
          <Button variant="secondary" onClick={() => open('cancel')}>
            Cancel meeting
          </Button>
        </div>
      )}
      {mode === 'move' && (
        <div className="space-y-3">
          <TimezoneSelect value={timezone} onChange={setTimezone} />
          <Slots path={path} timezone={timezone} value={slot} onChange={setSlot} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!slot} loading={change.isPending} onClick={() => change.mutate()}>
              {slot
                ? `Move to ${formatDay(slot, timezone)}, ${formatTime(slot, timezone)}`
                : 'Choose a new time'}
            </Button>
            <Button variant="ghost" onClick={() => open('view')}>
              Back
            </Button>
          </div>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="space-y-3">
          <p className="text-sm text-[#4B5563]">Cancel this meeting? {meeting.data.host} will be told.</p>
          <div className="flex gap-2">
            <Button variant="danger" loading={change.isPending} onClick={() => change.mutate()}>
              Yes, cancel it
            </Button>
            <Button variant="ghost" onClick={() => open('view')}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {change.isError && (
        <p role="alert" className="text-sm text-[#B91C1C]">
          {change.error.message}
        </p>
      )}
    </Shell>
  );
}
