/**
 * Workspace IANA timezone and business-hour utilities.
 * Preserves UTC timestamps while evaluating business windows accurately in local time (including DST transitions).
 */

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number; // 0 (Sun) - 6 (Sat)
}

export interface BusinessHoursPolicy {
  timezone: string;
  startHour?: number;
  endHour?: number;
  workDays?: number[]; // e.g., [1, 2, 3, 4, 5] for Mon-Fri
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];

export function isValidIanaTimeZone(timezone?: string | null): boolean {
  if (!timezone || typeof timezone !== 'string' || !timezone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeIanaTimeZone(timezone?: string | null): string {
  if (timezone && isValidIanaTimeZone(timezone)) {
    return timezone.trim();
  }
  return 'UTC';
}

export function getLocalDateParts(date: Date, timezone?: string | null): LocalDateParts {
  const tz = normalizeIanaTimeZone(timezone);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = dtf.formatToParts(date);
  const val = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  let hour = Number(val('hour'));
  if (hour === 24) hour = 0;

  return {
    year: Number(val('year')),
    month: Number(val('month')),
    day: Number(val('day')),
    hour,
    minute: Number(val('minute')),
    dayOfWeek: WEEKDAY_MAP[val('weekday')] ?? date.getUTCDay(),
  };
}

/**
 * Returns true if `date` falls inside configured local business hours & weekdays for `policy.timezone`.
 */
export function isBusinessHourInTimeZone(date: Date, policy: BusinessHoursPolicy): boolean {
  const local = getLocalDateParts(date, policy.timezone);
  const days =
    Array.isArray(policy.workDays) && policy.workDays.length > 0
      ? policy.workDays
      : DEFAULT_WORK_DAYS;

  if (!days.includes(local.dayOfWeek)) {
    return false;
  }

  const start = typeof policy.startHour === 'number' ? policy.startHour : 9;
  const end = typeof policy.endHour === 'number' ? policy.endHour : 17;
  return local.hour >= start && local.hour < end;
}

/**
 * Finds the next UTC Date >= `from` that sits inside the workspace's local business hours
 * (accounting cleanly for weekends, local wall clock offsets, and DST transitions).
 */
export function nextBusinessHourUtc(from: Date, policy: BusinessHoursPolicy): Date {
  if (isBusinessHourInTimeZone(from, policy)) {
    return new Date(from);
  }

  // Step hourly aligned to UTC top-of-hour, or check 30-min offsets (supports half-hour zones like Asia/Kolkata)
  const cursor = new Date(from);
  cursor.setUTCSeconds(0, 0);
  const mod = cursor.getUTCMinutes() % 30;
  cursor.setUTCMinutes(cursor.getUTCMinutes() + (mod === 0 ? 30 : 30 - mod));

  // Scan up to 10 days (480 half-hour slots)
  for (let i = 0; i < 480; i++) {
    if (isBusinessHourInTimeZone(cursor, policy)) {
      return cursor;
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 30);
  }

  return new Date(from.getTime() + 60 * 60 * 1000);
}

/**
 * Computes a UTC timestamp after adding delayDays/delayMinutes and optionally snapping
 * forward into the workspace's local business hours.
 */
export function computeScheduledResumeUtc(
  from: Date,
  opts: {
    delayDays?: number;
    delayMinutes?: number;
    timezone?: string | null;
    businessHoursOnly?: boolean;
    startHour?: number;
    endHour?: number;
    workDays?: number[];
  }
): Date {
  const baseMs =
    from.getTime() +
    Math.max(0, opts.delayDays ?? 0) * 86_400_000 +
    Math.max(0, opts.delayMinutes ?? 0) * 60_000;
  const target = new Date(baseMs);
  if (!opts.businessHoursOnly) {
    return target;
  }
  return nextBusinessHourUtc(target, {
    timezone: normalizeIanaTimeZone(opts.timezone),
    startHour: opts.startHour,
    endHour: opts.endHour,
    workDays: opts.workDays,
  });
}
