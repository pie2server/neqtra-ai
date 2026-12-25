import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma, type Meeting } from '@neqtra/database';
import { isTimezone } from '@neqtra/integrations';
import { AppError, ConflictError, NotFoundError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import {
  assertGuestMayBook,
  bookMeeting,
  cancelMeeting,
  findCalendar,
  getGuestSlots,
  listMeetingTypes,
  rescheduleMeeting,
  typeOptions,
} from './booking.service.js';
import { findContact } from './details.js';
import type { WorkingHours } from './slots.js';
import { draftMeetingFollowUp } from './follow-up.js';

/** What guests can use without an account. Never returns anything about the workspace's own data. */
export const publicBookingRouter = Router();

if (env.NODE_ENV !== 'test') {
  const limit = (windowMinutes: number, max: number, skipReads: boolean) =>
    rateLimit({
      windowMs: windowMinutes * 60_000,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => skipReads && req.method === 'GET',
      message: {
        success: false,
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
      },
    });
  publicBookingRouter.use(limit(10, 100, false));
  // Every booking makes Google send an email, so it must not be usable for spam
  publicBookingRouter.use(limit(60, 10, true));
}

/** Calendar problems are the host's business; a guest only needs to know to try again. */
const guestRoute =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) =>
    handler(req, res).catch((err) => {
      const internal = err instanceof AppError && (err.statusCode === 422 || err.statusCode === 502);
      next(
        internal
          ? new AppError(
              503,
              'BOOKING_UNAVAILABLE',
              'Booking isn’t available right now. Please try again in a few minutes.'
            )
          : err
      );
    });

async function findPage(where: { slug: string } | { workspaceId: string }) {
  const page = await prisma.bookingPage.findUnique({
    where: where as { slug: string },
    include: {
      workspace: {
        select: { deletedAt: true, organization: { select: { name: true, status: true } } },
      },
    },
  });
  if (
    !page?.enabled ||
    page.workspace.deletedAt ||
    page.workspace.organization.status === 'SUSPENDED' ||
    !(await findCalendar(page.workspaceId))
  ) {
    throw new NotFoundError('Booking page');
  }
  return page;
}

async function findType(req: Request) {
  const page = await findPage({ slug: String(req.params.slug) });
  const types = await listMeetingTypes(page.workspaceId, true);
  const type = types.find((t) => t.slug === req.params.type);
  if (!type) throw new NotFoundError('Meeting type');
  return { page, type };
}

/** A moved meeting keeps its length and the hours of its own type. */
async function slotsForMoving(meeting: Awaited<ReturnType<typeof findByToken>>) {
  const page = await findPage({ workspaceId: meeting.workspaceId });
  return getGuestSlots(page, {
    durationMin: lengthOf(meeting),
    workingHours: meeting.meetingType?.workingHours as WorkingHours | null | undefined,
    except: meeting,
  });
}

async function findByToken(req: Request) {
  const meeting = await prisma.meeting.findUnique({
    where: { manageToken: String(req.params.token) },
    include: {
      meetingType: true,
      workspace: { select: { organization: { select: { name: true } } } },
    },
  });
  if (!meeting) throw new NotFoundError('Meeting');
  return meeting;
}

const meetingForGuest = async (meeting: Meeting) => ({
  title: meeting.title,
  startTime: meeting.startTime,
  endTime: meeting.endTime,
  status: meeting.status,
  meetingUrl: meeting.meetingUrl,
  guestEmail: meeting.guestEmail,
  contact: await findContact(meeting.hostId),
});

const endOf = (start: Date, minutes: number) => new Date(start.getTime() + minutes * 60_000);
const lengthOf = (m: Meeting) => (m.endTime.getTime() - m.startTime.getTime()) / 60_000;

async function assertOffered(start: Date, slots: Date[]) {
  if (!slots.some((s) => s.getTime() === start.getTime())) {
    throw new ConflictError('That time was just taken. Please pick another one.');
  }
}

publicBookingRouter.get(
  '/manage/:token',
  guestRoute(async (req, res) => {
    const meeting = await findByToken(req);
    res.json({
      success: true,
      data: { ...(await meetingForGuest(meeting)), host: meeting.workspace.organization.name },
    });
  })
);

publicBookingRouter.get(
  '/manage/:token/slots',
  guestRoute(async (req, res) => {
    res.json({ success: true, data: await slotsForMoving(await findByToken(req)) });
  })
);

publicBookingRouter.post(
  '/manage/:token/reschedule',
  guestRoute(async (req, res) => {
    const start = new Date(z.object({ startTime: z.string().datetime() }).parse(req.body).startTime);
    const meeting = await findByToken(req);
    await assertOffered(start, await slotsForMoving(meeting));
    const updated = await rescheduleMeeting(meeting, start, endOf(start, lengthOf(meeting)), null);
    res.json({ success: true, data: await meetingForGuest(updated) });
  })
);

publicBookingRouter.post(
  '/manage/:token/cancel',
  guestRoute(async (req, res) => {
    const meeting = await findByToken(req);
    const updated = await cancelMeeting(meeting, null);
    if (meeting.status !== 'CANCELLED') await draftMeetingFollowUp(updated, 'cancel');
    res.json({ success: true, data: await meetingForGuest(updated) });
  })
);

publicBookingRouter.get(
  '/:slug',
  guestRoute(async (req, res) => {
    const page = await findPage({ slug: String(req.params.slug) });
    res.json({
      success: true,
      data: {
        host: page.workspace.organization.name,
        types: (await listMeetingTypes(page.workspaceId, true)).map((t) => ({
          slug: t.slug,
          name: t.name,
          description: t.description,
          durationMin: t.durationMin,
        })),
      },
    });
  })
);

publicBookingRouter.get(
  '/:slug/:type/slots',
  guestRoute(async (req, res) => {
    const { page, type } = await findType(req);
    res.json({ success: true, data: await getGuestSlots(page, typeOptions(type)) });
  })
);

publicBookingRouter.post(
  '/:slug/:type',
  guestRoute(async (req, res) => {
    const input = z
      .object({
        startTime: z.string().datetime(),
        // The name ends up in an email from Google, so it can't carry a link
        name: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .regex(/^[^<>\r\n]*$/)
          .refine((v) => !/:\/\/|www\./i.test(v)),
        email: z.string().trim().toLowerCase().email().max(200),
        notes: z.string().trim().max(1000).optional(),
        timezone: z.string().max(64).refine(isTimezone),
      })
      .parse(req.body);
    const { page, type } = await findType(req);
    const start = new Date(input.startTime);
    await assertGuestMayBook(page.workspaceId, input.email);
    await assertOffered(start, await getGuestSlots(page, typeOptions(type)));

    const meeting = await bookMeeting({
      organizationId: page.organizationId,
      workspaceId: page.workspaceId,
      title: `${type.name}: ${input.name}`,
      meetingTypeId: type.id,
      notes: input.notes,
      start,
      end: endOf(start, type.durationMin),
      timezone: page.timezone,
      guest: { email: input.email, name: input.name, timezone: input.timezone },
      actorId: null,
    });
    res.status(201).json({
      success: true,
      data: { ...(await meetingForGuest(meeting)), manageToken: meeting.manageToken },
    });
  })
);
