import { Router } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '@neqtra/database';
import { isTimezone, zonedToUtc } from '@neqtra/integrations';
import { meetingHappened } from '../workflows/events.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { AppError, ConflictError, NotFoundError, slugify, ValidationError } from '@neqtra/shared';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import {
  assignMeeting,
  bookMeeting,
  cancelMeeting,
  findCalendar,
  getBookingPage,
  getCalendarChoices,
  getSlots,
  listMeetingTypes,
  rescheduleMeeting,
} from './booking.service.js';
import { bookingUrl, isPublicApp, sendMeetingDetails } from './details.js';
import { DEFAULT_REMINDER, findMailbox } from './reminders.js';
import { draftMeetingFollowUp } from './follow-up.js';

export const meetingsRouter = Router();

meetingsRouter.use(requireAuth, requireTenantContext);

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const ws = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!ws) throw new NotFoundError('Workspace');
  return ws.id;
}

const timezone = z.string().max(64).refine(isTimezone, 'Unknown time zone');
const durationMin = z.coerce.number().int().min(10).max(240);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');

const dayHours = z
  .object({ start: clock, end: clock })
  .refine((h) => h.end > h.start, 'The end must be after the start')
  .nullable();
const weekHours = z.array(dayHours).length(7);
const json = (value: unknown) => value as Prisma.InputJsonValue;

async function findMeeting(req: AuthenticatedRequest) {
  const meeting = await prisma.meeting.findFirst({
    where: {
      id: String(req.params.id),
      organizationId: req.tenant!.organizationId,
      workspaceId: await resolveWorkspaceId(req),
    },
  });
  if (!meeting) throw new NotFoundError('Meeting');
  return meeting;
}

meetingsRouter.get(
  '/',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const meetings = await prisma.meeting.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        omit: { manageToken: true },
        include: {
          host: { select: { id: true, fullName: true } },
          reminders: { where: { status: 'SENT' }, select: { startTime: true } },
          lead: { include: { contact: { select: { firstName: true, lastName: true, email: true } } } },
        },
        orderBy: { startTime: 'asc' },
      });
      res.json({ success: true, data: meetings });
    } catch (err) {
      next(err);
    }
  }
);

async function describeSettings(workspaceId: string, guestTimezone?: string) {
  const page = await getBookingPage(workspaceId, guestTimezone);
  const [types, calendar, mailbox] = await Promise.all([
    listMeetingTypes(workspaceId),
    findCalendar(workspaceId),
    findMailbox(workspaceId),
  ]);
  return {
    ...page,
    reminderSubject: page.reminderSubject ?? DEFAULT_REMINDER.subject,
    reminderText: page.reminderText ?? DEFAULT_REMINDER.text,
    types,
    /** The address that reminders are sent from. */
    mailbox: mailbox?.displayName ?? null,
    calendar: calendar?.displayName ?? null,
    url: bookingUrl(page.slug),
    /** False while customers can't open the link because the app runs on this computer only. */
    urlIsPublic: isPublicApp,
  };
}

/**
 * GET /api/v1/meetings/settings?timezone=Asia/Kolkata
 * The time zone is only used the first time, as the starting value.
 */
meetingsRouter.get(
  '/settings',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const hint = timezone.safeParse(req.query.timezone);
      const data = await describeSettings(await resolveWorkspaceId(req), hint.data);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.patch(
  '/settings',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { workingHours, dateOverrides, ...input } = z
        .object({
          enabled: z.boolean(),
          offerInReplies: z.boolean(),
          timezone,
          workingHours: weekHours,
          dateOverrides: z
            .array(
              z
                .object({ from: z.string().date(), to: z.string().date(), hours: dayHours })
                .refine((o) => o.to >= o.from, 'The last day must be after the first')
            )
            .max(100),
          extraCalendars: z.array(z.string().min(1).max(300)).max(20),
          sendDetails: z.boolean(),
          agentBooking: z.enum(['OFF', 'APPROVAL', 'AUTO']),
          remindersOn: z.boolean(),
          reminderMinutes: z.array(z.number().int().min(10).max(10_080)).min(1).max(4),
          reminderSubject: z.string().trim().min(1).max(150),
          reminderText: z.string().trim().min(1).max(2000),
          bufferMin: z.number().int().min(0).max(120),
          minNoticeHours: z.number().int().min(0).max(168),
          maxDaysAhead: z.number().int().min(1).max(60),
        })
        .partial()
        .parse(req.body);
      const workspaceId = await resolveWorkspaceId(req);
      const page = await getBookingPage(workspaceId);
      if (input.enabled && !(await findCalendar(workspaceId))) {
        throw new AppError(
          422,
          'CALENDAR_REQUIRED',
          'Connect Google Calendar first, so that guests only see times when you are free.'
        );
      }
      if (input.remindersOn && !(await findMailbox(workspaceId))) {
        throw new AppError(422, 'MAILBOX_REQUIRED', 'Connect Gmail or Outlook first to send reminders.');
      }
      await prisma.bookingPage.update({
        where: { id: page.id },
        data: {
          ...input,
          ...(workingHours ? { workingHours: json(workingHours) } : {}),
          ...(dateOverrides ? { dateOverrides: json(dateOverrides) } : {}),
        },
      });
      res.json({ success: true, data: await describeSettings(workspaceId) });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.get(
  '/calendars',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const data = await getCalendarChoices(await resolveWorkspaceId(req));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

const typeInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).nullable(),
  durationMin,
  workingHours: weekHours.nullable(),
  enabled: z.boolean(),
  hostId: z.string().uuid().nullable(),
});

async function assertTeammate(req: AuthenticatedRequest, userId?: string | null) {
  if (!userId) return;
  const { organizationId } = req.tenant!;
  if (!(await prisma.organizationMember.count({ where: { organizationId, userId } }))) {
    throw new ValidationError('That person is not in your team.');
  }
}

async function findType(req: AuthenticatedRequest) {
  const workspaceId = await resolveWorkspaceId(req);
  const type = await prisma.meetingType.findFirst({
    where: { id: String(req.params.id), workspaceId },
  });
  if (!type) throw new NotFoundError('Meeting type');
  return type;
}

const typeData = ({ workingHours, ...input }: Partial<z.infer<typeof typeInput>>) => ({
  ...input,
  ...(workingHours === undefined
    ? {}
    : { workingHours: workingHours ? json(workingHours) : Prisma.DbNull }),
});

meetingsRouter.post(
  '/types',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = typeInput
        .partial({ description: true, workingHours: true, enabled: true, hostId: true })
        .parse(req.body);
      await assertTeammate(req, input.hostId);
      const workspaceId = await resolveWorkspaceId(req);
      const types = await listMeetingTypes(workspaceId);
      if (types.length >= 20) throw new ValidationError('You can have up to 20 meeting types.');
      const base = slugify(input.name) || 'meeting';
      let slug = base;
      for (let n = 2; types.some((t) => t.slug === slug); n += 1) slug = `${base}-${n}`;
      const type = await prisma.meetingType.create({
        data: {
          ...typeData(input),
          name: input.name,
          workspaceId,
          slug,
          position: Math.max(0, ...types.map((t) => t.position + 1)),
        },
      });
      res.status(201).json({ success: true, data: type });
    } catch (err) {
      next(err);
    }
  }
);

/** The link stays the same when a type is renamed, so links already sent keep working. */
meetingsRouter.patch(
  '/types/:id',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { first, ...input } = typeInput
        .extend({ first: z.literal(true) })
        .partial()
        .parse(req.body);
      const type = await findType(req);
      await assertTeammate(req, input.hostId);
      const { _min } = await prisma.meetingType.aggregate({
        where: { workspaceId: type.workspaceId },
        _min: { position: true },
      });
      const updated = await prisma.meetingType.update({
        where: { id: type.id },
        data: { ...typeData(input), ...(first ? { position: (_min.position ?? 0) - 1 } : {}) },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.delete(
  '/types/:id',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const type = await findType(req);
      if ((await listMeetingTypes(type.workspaceId)).length === 1) {
        throw new ValidationError('Keep at least one meeting type, or switch bookings off.');
      }
      await prisma.meetingType.delete({ where: { id: type.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/meetings/availability?date=YYYY-MM-DD&durationMin=30&meetingId=
 * One day's slots in the booking hours, checked against our meetings and the connected calendar.
 */
meetingsRouter.get(
  '/availability',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const query = z
        .object({
          date: z.string().date().optional(),
          durationMin: durationMin.optional(),
          meetingId: z.string().uuid().optional(),
        })
        .parse(req.query);
      const workspaceId = await resolveWorkspaceId(req);
      const page = await getBookingPage(workspaceId);
      const date = query.date ?? new Date().toISOString().slice(0, 10);
      const moving = query.meetingId
        ? await prisma.meeting.findFirst({ where: { id: query.meetingId, workspaceId } })
        : null;
      const slots = await getSlots(
        page,
        zonedToUtc(date, 0, page.timezone),
        zonedToUtc(date, 24 * 60, page.timezone),
        { durationMin: query.durationMin, except: moving ?? undefined }
      );
      const now = new Date();
      res.json({
        success: true,
        data: {
          date,
          timezone: page.timezone,
          slots: slots.map((s) => ({ ...s, available: s.available && s.start > now })),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/meetings
 * Books a time. Google Calendar, when connected, creates the event and emails the guest.
 */
meetingsRouter.post(
  '/',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const organizationId = req.tenant!.organizationId;
      const input = z
        .object({
          title: z.string().trim().min(2).max(200),
          description: z.string().max(1000).optional(),
          guestName: z.string().trim().max(100).optional(),
          guestEmail: z.string().trim().toLowerCase().email().optional(),
          leadId: z.string().uuid().optional(),
          meetingTypeId: z.string().uuid().optional(),
          conversationId: z.string().uuid().optional(),
          hostId: z.string().uuid().optional(),
          startTime: z.string().datetime(),
          endTime: z.string().datetime(),
          timezone: timezone.default('UTC'),
          idempotencyKey: z.string().max(128).optional(),
        })
        .parse(req.body);

      const idempotencyKey = input.idempotencyKey && `${organizationId}:${input.idempotencyKey}`;
      if (idempotencyKey) {
        const existing = await prisma.meeting.findUnique({ where: { idempotencyKey } });
        if (existing) {
          res.json({ success: true, data: existing });
          return;
        }
      }
      const start = new Date(input.startTime);
      const end = new Date(input.endTime);
      if (end <= start) throw new ValidationError('The meeting must end after it starts.');
      if (start <= new Date()) throw new ValidationError('That time has already passed.');
      const scope = { workspaceId, organizationId };
      if (input.leadId) {
        const lead = await prisma.lead.findFirst({
          where: { id: input.leadId, ...scope, deletedAt: null },
        });
        if (!lead) throw new NotFoundError('Lead');
      }
      if (input.meetingTypeId) {
        const type = await prisma.meetingType.findFirst({
          where: { id: input.meetingTypeId, workspaceId },
        });
        if (!type) throw new NotFoundError('Meeting type');
      }
      if (input.conversationId) {
        const conversation = await prisma.conversation.findFirst({
          where: { id: input.conversationId, ...scope },
        });
        if (!conversation) throw new NotFoundError('Conversation');
      }

      const meeting = await bookMeeting({
        organizationId,
        workspaceId,
        title: input.title,
        notes: input.description,
        start,
        end,
        timezone: input.timezone,
        guest: input.guestEmail
          ? { email: input.guestEmail, name: input.guestName || undefined }
          : undefined,
        leadId: input.leadId,
        meetingTypeId: input.meetingTypeId,
        conversationId: input.conversationId,
        hostId: input.hostId,
        idempotencyKey,
        actorId: req.auth!.userId,
      });
      res.status(201).json({ success: true, data: meeting });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/reschedule',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z.object({ startTime: z.string().datetime() }).parse(req.body);
      const meeting = await findMeeting(req);
      const start = new Date(input.startTime);
      if (start <= new Date()) throw new ValidationError('That time has already passed.');
      const length = meeting.endTime.getTime() - meeting.startTime.getTime();
      const end = new Date(start.getTime() + length);
      const updated = await rescheduleMeeting(meeting, start, end, req.auth!.userId);
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/cancel',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const updated = await cancelMeeting(await findMeeting(req), req.auth!.userId);
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/assign',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { hostId } = z.object({ hostId: z.string().uuid() }).parse(req.body);
      const updated = await assignMeeting(await findMeeting(req), hostId, req.auth!.userId);
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

/** Emails the customer the link and their contact person, also when that was done before. */
meetingsRouter.post(
  '/:id/send-details',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { id, guestEmail } = await findMeeting(req);
      const { outcome, error } = await sendMeetingDetails(id, {
        again: true,
        actorId: req.auth!.userId,
      });
      if (outcome !== 'sent') {
        throw new AppError(
          outcome === 'failed' ? 502 : 422,
          'NOT_SENT',
          error ?? 'There is nothing to send: this meeting has no video link or no customer email.'
        );
      }
      res.json({ success: true, data: { guestEmail } });
    } catch (err) {
      next(err);
    }
  }
);

meetingsRouter.post(
  '/:id/no-show',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await findMeeting(req);
      if (existing.status === 'CANCELLED') throw new ConflictError('This meeting was cancelled.');
      const { count } = await prisma.meeting.updateMany({
        where: { id: existing.id, status: { not: 'NO_SHOW' } },
        data: { status: 'NO_SHOW' },
      });
      const updated = await prisma.meeting.findUniqueOrThrow({
        where: { id: existing.id },
        omit: { manageToken: true },
      });
      if (!count) {
        res.json({ success: true, data: updated });
        return;
      }
      await recordActivityEvent({
        organizationId: existing.organizationId,
        workspaceId: existing.workspaceId,
        actorId: req.auth!.userId,
        leadId: existing.leadId,
        eventType: 'MEETING_NO_SHOW',
        title: `Marked meeting no-show: ${existing.title}`,
      });
      void meetingHappened(existing.id, 'meeting.no_show');
      await draftMeetingFollowUp(existing, 'noShow');
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);
