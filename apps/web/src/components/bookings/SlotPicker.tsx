import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';
import { dayKey, formatDay, formatTime } from '../../lib/bookings';

const DAYS_SHOWN = 5;

/** Lets someone choose a day and then a start time, shown in their own time zone. */
export function SlotPicker({
  slots,
  timezone,
  value,
  onChange,
}: {
  slots: string[];
  timezone: string;
  value: string | null;
  onChange: (slot: string | null) => void;
}) {
  const days = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const slot of slots) {
      const key = dayKey(slot, timezone);
      grouped.set(key, [...(grouped.get(key) ?? []), slot]);
    }
    return [...grouped.entries()];
  }, [slots, timezone]);
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  const lastPage = Math.max(0, Math.ceil(days.length / DAYS_SHOWN) - 1);
  const shownPage = Math.min(page, lastPage);
  const shown = days.slice(shownPage * DAYS_SHOWN, (shownPage + 1) * DAYS_SHOWN);
  const active = shown.find(([key]) => key === chosenDay) ?? shown[0];

  if (!active) {
    return (
      <p className="text-sm text-[#6B7280] py-8 text-center">
        There are no free times at the moment.
      </p>
    );
  }

  const turn = (by: number) => {
    setPage(shownPage + by);
    onChange(null);
  };
  const arrow =
    'h-8 w-8 shrink-0 grid place-items-center rounded-md text-[#4B5563] hover:bg-[#F1F3F6] disabled:opacity-30 disabled:pointer-events-none';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Earlier days"
          className={arrow}
          disabled={shownPage === 0}
          onClick={() => turn(-1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="grid grid-cols-5 gap-1.5 flex-1">
          {shown.map(([key, [first]]) => {
            const isActive = key === active[0];
            const part = (options: Intl.DateTimeFormatOptions) =>
              new Intl.DateTimeFormat(undefined, { ...options, timeZone: timezone }).format(
                new Date(first)
              );
            return (
              <button
                key={key}
                type="button"
                aria-pressed={isActive}
                aria-label={formatDay(first, timezone)}
                onClick={() => {
                  setChosenDay(key);
                  onChange(null);
                }}
                className={cn(
                  'rounded-lg border py-2 text-center transition-colors',
                  isActive
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-[#E5E7EB] hover:border-[#111827]'
                )}
              >
                <span className="block text-[11px] opacity-70">{part({ weekday: 'short' })}</span>
                <span className="block text-sm font-semibold">{part({ day: 'numeric' })}</span>
                <span className="block text-[11px] opacity-70">{part({ month: 'short' })}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="Later days"
          className={arrow}
          disabled={shownPage === lastPage}
          onClick={() => turn(1)}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <TimeGrid slots={active[1]} timezone={timezone} value={value} onChange={onChange} />
    </div>
  );
}

export function TimeGrid({
  slots,
  timezone,
  value,
  onChange,
}: {
  slots: string[];
  timezone: string;
  value: string | null;
  onChange: (slot: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-60 overflow-y-auto">
      {slots.map((slot) => (
        <button
          key={slot}
          type="button"
          aria-pressed={slot === value}
          onClick={() => onChange(slot)}
          className={cn(
            'h-9 rounded-lg border text-xs font-medium transition-colors',
            slot === value
              ? 'bg-[#111827] text-white border-[#111827]'
              : 'bg-white text-[#111827] border-[#E5E7EB] hover:border-[#111827]'
          )}
        >
          {formatTime(slot, timezone)}
        </button>
      ))}
    </div>
  );
}
