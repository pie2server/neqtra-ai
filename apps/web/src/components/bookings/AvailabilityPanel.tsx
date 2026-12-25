import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { api } from '../../lib/api';
import { dayKey, timezoneLabel, timezones, type BookingSettings } from '../../lib/bookings';
import { Button } from '../ui/Button';
import { Card, Skeleton } from '../ui/Primitives';
import {
  Choice,
  field,
  hoursInvalid,
  HoursInputs,
  Labelled,
  NINE_TO_FIVE,
  saveSettings,
  useSaveBookings,
  WeekHours,
} from './fields';

export function AvailabilityPanel({ settings }: { settings: BookingSettings }) {
  const [draft, setDraft] = useState<Partial<BookingSettings>>({});
  const form = { ...settings, ...draft };
  const set = (change: Partial<BookingSettings>) => setDraft((d) => ({ ...d, ...change }));
  const save = useSaveBookings(saveSettings);
  const calendars = useQuery({
    queryKey: ['booking-calendars', settings.calendar],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; primary: boolean }>>('/meetings/calendars'),
    enabled: Boolean(settings.calendar),
    retry: false,
  });

  type Override = BookingSettings['dateOverrides'][number];
  const setOverride = (index: number, change: Partial<Override>) =>
    set({
      dateOverrides: form.dateOverrides.map((o, i) => (i === index ? { ...o, ...change } : o)),
    });
  const today = dayKey(new Date().toISOString(), form.timezone);
  const invalid =
    form.workingHours.some(hoursInvalid) ||
    form.dateOverrides.some((o) => !o.from || o.to < o.from || hoursInvalid(o.hours));

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(draft, { onSuccess: () => setDraft({}) });
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[#111827]">Booking hours</h2>
          <Labelled label="Your time zone">
            <select
              value={form.timezone}
              onChange={(e) => set({ timezone: e.target.value })}
              className={`${field} w-full`}
            >
              {timezones(form.timezone).map((tz) => (
                <option key={tz} value={tz}>
                  {timezoneLabel(tz)}
                </option>
              ))}
            </select>
          </Labelled>
          <WeekHours
            value={form.workingHours}
            onChange={(workingHours) => set({ workingHours })}
          />
        </Card>

        <div className="space-y-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#111827]">Days off and special hours</h2>
            {!form.dateOverrides.length && (
              <p className="text-xs text-[#6B7280]">
                Add holidays, or different hours for certain dates.
              </p>
            )}
            {form.dateOverrides.map((o, i) => (
              <div key={i} className="rounded-lg border border-[#E5E7EB] p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    required
                    aria-label="First day"
                    value={o.from}
                    onChange={(e) =>
                      setOverride(i, {
                        from: e.target.value,
                        to: o.to < e.target.value ? e.target.value : o.to,
                      })
                    }
                    className={`${field} min-w-0 flex-1`}
                  />
                  <span className="text-xs text-[#6B7280]">to</span>
                  <input
                    type="date"
                    required
                    aria-label="Last day"
                    min={o.from}
                    value={o.to}
                    onChange={(e) => setOverride(i, { to: e.target.value })}
                    className={`${field} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() =>
                      set({ dateOverrides: form.dateOverrides.filter((_, j) => j !== i) })
                    }
                    className="text-[#6B7280] hover:text-[#DC2626]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <select
                    aria-label="Hours on these days"
                    value={o.hours ? 'special' : 'off'}
                    onChange={(e) =>
                      setOverride(i, { hours: e.target.value === 'off' ? null : NINE_TO_FIVE })
                    }
                    className={`${field} w-full sm:w-32`}
                  >
                    <option value="off">Day off</option>
                    <option value="special">Special hours</option>
                  </select>
                  {o.hours && (
                    <HoursInputs
                      label="Special hours"
                      hours={o.hours}
                      onChange={(hours) => setOverride(i, { hours })}
                    />
                  )}
                </div>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                set({
                  dateOverrides: [...form.dateOverrides, { from: today, to: today, hours: null }],
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add dates
            </Button>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#111827]">Calendars that block time</h2>
            {!settings.calendar ? (
              <p className="text-xs text-[#6B7280]">Connect Google Calendar to choose calendars.</p>
            ) : calendars.isError ? (
              <p className="text-xs text-[#B91C1C]">{calendars.error.message}</p>
            ) : !calendars.data ? (
              <Skeleton className="h-12 w-full" />
            ) : (
              calendars.data.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-xs text-[#111827]">
                  <input
                    type="checkbox"
                    disabled={c.primary}
                    checked={c.primary || form.extraCalendars.includes(c.id)}
                    onChange={(e) =>
                      set({
                        extraCalendars: e.target.checked
                          ? [...form.extraCalendars, c.id]
                          : form.extraCalendars.filter((id) => id !== c.id),
                      })
                    }
                  />
                  <span className="min-w-0 break-words">
                    {c.name}
                    {c.primary && <span className="text-[#6B7280]"> (main, always checked)</span>}
                  </span>
                </label>
              ))
            )}
          </Card>

          <Card className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Choice
              label="Gap between"
              value={form.bufferMin}
              options={[0, 5, 10, 15, 30, 60].map((m) => [m, m ? `${m} minutes` : 'None'])}
              onChange={(bufferMin) => set({ bufferMin })}
            />
            <Choice
              label="Shortest notice"
              value={form.minNoticeHours}
              options={[
                [0, 'None'],
                [1, '1 hour'],
                [4, '4 hours'],
                [24, '1 day'],
                [48, '2 days'],
              ]}
              onChange={(minNoticeHours) => set({ minNoticeHours })}
            />
            <Choice
              label="How far ahead"
              value={form.maxDaysAhead}
              options={[
                [7, '1 week'],
                [14, '2 weeks'],
                [30, '30 days'],
                [60, '60 days'],
              ]}
              onChange={(maxDaysAhead) => set({ maxDaysAhead })}
            />
          </Card>
        </div>
      </div>
      <Button
        type="submit"
        disabled={!Object.keys(draft).length || invalid}
        loading={save.isPending}
      >
        Save changes
      </Button>
    </form>
  );
}
