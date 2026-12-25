export interface Meeting {
  id: string;
  title: string;
  description: string | null;
  startTime: string;
  endTime: string;
  status: 'PROPOSED' | 'CONFIRMED' | 'RESCHEDULED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
  meetingUrl: string | null;
  externalEventId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestResponse: string | null;
  conversationId: string | null;
  leadId: string | null;
  meetingTypeId: string | null;
  /** The team member who takes it. */
  host?: { id: string; fullName: string } | null;
  /** When the customer was emailed the link. */
  detailsSentAt: string | null;
  /** Reminders that were sent, each for the start time it announced. */
  reminders?: Array<{ startTime: string }>;
}

export type DayHours = { start: string; end: string } | null;
/** Sunday first. */
export type WorkingHours = DayHours[];

export interface MeetingType {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  durationMin: number;
  /** Null uses the general hours. */
  workingHours: WorkingHours | null;
  enabled: boolean;
  /** Null means whoever handles the customer. */
  hostId: string | null;
}

/** A booking that is made when the agent's reply is approved. */
export interface MeetingProposal {
  title: string;
  start: string;
  end: string;
  timezone: string;
}

export interface BookingSettings {
  enabled: boolean;
  offerInReplies: boolean;
  agentBooking: 'OFF' | 'APPROVAL' | 'AUTO';
  timezone: string;
  workingHours: WorkingHours;
  dateOverrides: Array<{ from: string; to: string; hours: DayHours }>;
  extraCalendars: string[];
  types: MeetingType[];
  sendDetails: boolean;
  remindersOn: boolean;
  reminderMinutes: number[];
  reminderSubject: string;
  reminderText: string;
  mailbox: string | null;
  bufferMin: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  calendar: string | null;
  url: string;
  urlIsPublic: boolean;
}

/** Some browsers still use the old name for India, which would look odd in emails. */
const modernName = (timezone: string) =>
  timezone === 'Asia/Calcutta' ? 'Asia/Kolkata' : timezone;

export const myTimezone = modernName(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

export function timezones(include: string): string[] {
  return [...new Set([include, myTimezone, 'UTC', ...Intl.supportedValuesOf('timeZone').map(modernName)])];
}

export const timezoneLabel = (timezone: string) => timezone.replaceAll('_', ' ');

const format = (options: Intl.DateTimeFormatOptions) => (iso: string, timezone: string) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: timezone }).format(new Date(iso));

export const formatTime = format({ hour: 'numeric', minute: '2-digit' });
export const formatDay = format({ weekday: 'long', day: 'numeric', month: 'long' });

/** YYYY-MM-DD as seen in the time zone. */
export function dayKey(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

export const proposalTime = ({ start, timezone }: MeetingProposal) =>
  `${formatDay(start, timezone)}, ${formatTime(start, timezone)} (${timezoneLabel(timezone)})`;
