import { zonedToUtc } from '../core/time.js';

const API = 'https://www.googleapis.com/calendar/v3';
const EVENTS = '/calendars/primary/events';

export class GoogleCalendarError extends Error {
  constructor(readonly status: number) {
    super(`Google Calendar request failed (${status})`);
    this.name = 'GoogleCalendarError';
  }
}

interface GoogleTime {
  date?: string;
  dateTime?: string;
}

interface GoogleEvent {
  id: string;
  status?: string;
  transparency?: string;
  eventType?: string;
  hangoutLink?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  attendees?: Array<{ email?: string; self?: boolean; responseStatus?: string }>;
}

export interface BusyTime {
  eventId: string;
  start: Date;
  end: Date;
}

export interface CalendarEvent {
  start: Date;
  end: Date;
  meetingUrl: string | null;
  attendees: Array<{ email: string; response: string }>;
}

/** Null when the event doesn't exist (any more). */
async function call<T>(
  accessToken: string,
  method: string,
  path: string,
  body?: object
): Promise<T | null> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new GoogleCalendarError(res.status);
  return res.status === 204 ? null : ((await res.json()) as T);
}

const toEvent = (event: GoogleEvent): CalendarEvent | null =>
  event.status === 'cancelled' || !event.start?.dateTime || !event.end?.dateTime
    ? null
    : {
        start: new Date(event.start.dateTime),
        end: new Date(event.end.dateTime),
        meetingUrl: event.hangoutLink ?? null,
        attendees: (event.attendees ?? []).map((a) => ({
          email: a.email?.toLowerCase() ?? '',
          response: a.responseStatus ?? 'needsAction',
        })),
      };

export interface CalendarSummary {
  id: string;
  name: string;
  primary: boolean;
}

/** Every calendar the account can see, the main one first. */
export async function listCalendars(accessToken: string): Promise<CalendarSummary[]> {
  const res = await call<{
    items?: Array<{ id: string; summary?: string; summaryOverride?: string; primary?: boolean }>;
  }>(accessToken, 'GET', '/users/me/calendarList?maxResults=250');
  return (res?.items ?? [])
    .map((c) => ({
      id: c.id,
      name: c.summaryOverride ?? c.summary ?? c.id,
      primary: Boolean(c.primary),
    }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

/**
 * Everything that blocks time in a calendar. Ignores "free" and declined events. An extra calendar
 * that no longer exists blocks nothing.
 */
export async function fetchCalendarBusyTimes(
  accessToken: string,
  from: Date,
  to: Date,
  calendarId = 'primary'
): Promise<BusyTime[]> {
  const busy: BusyTime[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: 'true',
      maxResults: '2500',
      fields:
        'nextPageToken,timeZone,items(id,status,transparency,eventType,start,end,attendees(self,responseStatus))',
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await call<{ nextPageToken?: string; timeZone?: string; items?: GoogleEvent[] }>(
      accessToken,
      'GET',
      `/calendars/${encodeURIComponent(calendarId)}/events?${params}`
    );
    if (!page) {
      if (calendarId !== 'primary') return [];
      throw new GoogleCalendarError(404);
    }
    const toDate = (time: GoogleTime) =>
      time.dateTime ? new Date(time.dateTime) : zonedToUtc(time.date!, 0, page.timeZone ?? 'UTC');
    for (const event of page.items ?? []) {
      const ignored =
        !event.start ||
        !event.end ||
        event.status === 'cancelled' ||
        event.transparency === 'transparent' ||
        event.eventType === 'workingLocation' ||
        event.attendees?.some((a) => a.self && a.responseStatus === 'declined');
      if (!ignored) {
        busy.push({ eventId: event.id, start: toDate(event.start!), end: toDate(event.end!) });
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return busy;
}

export interface CalendarPerson {
  email: string;
  name?: string;
  /** Their answer so far, which Google would otherwise forget. */
  response?: string | null;
}

const toAttendees = (people: CalendarPerson[]) =>
  people.map((p) => ({
    email: p.email,
    displayName: p.name,
    ...(p.response ? { responseStatus: p.response } : {}),
  }));

/** Creates the event with a Google Meet link. Google emails the invitation to everyone in it. */
export async function createCalendarEvent(
  accessToken: string,
  input: {
    /** Chosen by us, so that a repeated request can't create a second event. */
    eventId: string;
    title: string;
    description?: string;
    start: Date;
    end: Date;
    timezone: string;
    people: CalendarPerson[];
  }
): Promise<CalendarEvent> {
  const event = await call<GoogleEvent>(
    accessToken,
    'POST',
    `${EVENTS}?sendUpdates=all&conferenceDataVersion=1`,
    {
      id: input.eventId,
      summary: input.title,
      description: input.description,
      start: { dateTime: input.start.toISOString(), timeZone: input.timezone },
      end: { dateTime: input.end.toISOString(), timeZone: input.timezone },
      attendees: toAttendees(input.people),
      conferenceData: {
        createRequest: {
          requestId: input.eventId,
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    }
  );
  const created = event && toEvent(event);
  if (!created) throw new GoogleCalendarError(404);
  return created;
}

export async function getCalendarEvent(
  accessToken: string,
  eventId: string
): Promise<CalendarEvent | null> {
  const event = await call<GoogleEvent>(accessToken, 'GET', `${EVENTS}/${eventId}`);
  return event && toEvent(event);
}

/** Null when the event was deleted from the calendar. Google tells the guest about the new time. */
export async function moveCalendarEvent(
  accessToken: string,
  eventId: string,
  start: Date,
  end: Date
): Promise<CalendarEvent | null> {
  const event = await call<GoogleEvent>(accessToken, 'PATCH', `${EVENTS}/${eventId}?sendUpdates=all`, {
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
  });
  return event && toEvent(event);
}

/** Replaces who takes part. Google tells everyone. Null when the event was deleted. */
export async function changeCalendarPeople(
  accessToken: string,
  eventId: string,
  input: { description: string; people: CalendarPerson[] }
): Promise<CalendarEvent | null> {
  const event = await call<GoogleEvent>(accessToken, 'PATCH', `${EVENTS}/${eventId}?sendUpdates=all`, {
    description: input.description,
    attendees: toAttendees(input.people),
  });
  return event && toEvent(event);
}

/** Google tells the guest. Already deleted counts as done. */
export async function cancelCalendarEvent(accessToken: string, eventId: string): Promise<void> {
  await call(accessToken, 'DELETE', `${EVENTS}/${eventId}?sendUpdates=all`);
}
