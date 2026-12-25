const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timezone, format);
  }
  return format;
}

export function isTimezone(value: string): boolean {
  try {
    formatter(value);
    return true;
  } catch {
    return false;
  }
}

/** The clock reading in a time zone, written as if it were UTC. */
function wallClock(at: number, timezone: string): number {
  const part = Object.fromEntries(
    formatter(timezone)
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)])
  );
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

/** The date (YYYY-MM-DD) that people in a time zone see at this moment. */
export function localDate(at: Date, timezone: string): string {
  return new Date(wallClock(at.getTime(), timezone)).toISOString().slice(0, 10);
}

/** The moment a clock in the time zone shows this date and time, daylight saving included. */
export function zonedToUtc(date: string, minutes: number, timezone: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  const offsetAt = (at: number) => wallClock(at, timezone) - at;
  const guess = wall - offsetAt(wall);
  // The first guess can land on the other side of a clock change
  return new Date(wall - offsetAt(guess));
}
