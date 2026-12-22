import { localDate, zonedToUtc } from '@neqtra/integrations';

/** Sunday first; null is a day off. */
export type WorkingHours = Array<{ start: string; end: string } | null>;

/** A holiday (no hours) or special opening hours, for one date or a period. */
export interface DateOverride {
  from: string;
  to: string;
  hours: { start: string; end: string } | null;
}

const WEEKDAY = { start: '09:00', end: '17:00' };
export const DEFAULT_WORKING_HOURS: WorkingHours = [
  null,
  WEEKDAY,
  WEEKDAY,
  WEEKDAY,
  WEEKDAY,
  WEEKDAY,
  null,
];

const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Every bookable start between two moments, with whether it is still free. */
export function listSlots(input: {
  from: Date;
  to: Date;
  timezone: string;
  workingHours: WorkingHours;
  overrides?: DateOverride[];
  durationMin: number;
  bufferMin: number;
  busy: Array<{ start: Date; end: Date }>;
}): Array<{ start: Date; end: Date; available: boolean }> {
  const { from, to, timezone, workingHours, durationMin, bufferMin, busy } = input;
  const step = Math.min(durationMin, 30);
  const buffer = bufferMin * 60_000;
  const slots = [];
  // The shortest period wins, so one special day can sit inside a longer holiday
  const overrides = [...(input.overrides ?? [])].sort(
    (a, b) => Date.parse(a.to) - Date.parse(a.from) - (Date.parse(b.to) - Date.parse(b.from))
  );

  const lastDay = localDate(to, timezone);
  for (
    let day = localDate(from, timezone);
    day <= lastDay;
    day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  ) {
    const override = overrides.find((o) => o.from <= day && day <= o.to);
    const hours = override
      ? override.hours
      : workingHours[new Date(`${day}T00:00:00Z`).getUTCDay()];
    if (!hours) continue;
    for (let at = toMinutes(hours.start); at + durationMin <= toMinutes(hours.end); at += step) {
      const start = zonedToUtc(day, at, timezone);
      const end = new Date(start.getTime() + durationMin * 60_000);
      if (start < from || start >= to) continue;
      const available = !busy.some(
        (b) =>
          b.start.getTime() - buffer < end.getTime() && b.end.getTime() + buffer > start.getTime()
      );
      slots.push({ start, end, available });
    }
  }
  return slots;
}
