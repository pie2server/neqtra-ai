import { Router } from 'express';
import { z } from 'zod';
import {
  loadReceptionists,
  republishReceptionists,
  syncNumber,
  syncReceptionist,
  whyNotAnswering,
} from '../receptionist/receptionist.service.js';
import { prisma } from '@neqtra/database';
import { AppError, NotFoundError } from '@neqtra/shared';
import { requireAdminPermission, type AuthenticatedRequest } from '../../middleware/auth.js';
import {
  executeEmergencyControl,
  getAdminTelephonyOverview,
} from '../dialer/analytics-billing.service.js';

export const adminTelephonyRouter = Router();

adminTelephonyRouter.get(
  '/overview',
  requireAdminPermission('admin:overview:read'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const overview = await getAdminTelephonyOverview();
      res.json({ success: true, data: overview });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.get(
  '/rate-cards',
  requireAdminPermission('admin:billing:manage'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const cards = await prisma.telephonyRateCard.findMany({
        orderBy: [{ organizationId: 'asc' }, { countryCode: 'asc' }, { direction: 'asc' }],
      });
      res.json({ success: true, data: cards });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.post(
  '/rate-cards',
  requireAdminPermission('admin:billing:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          organizationId: z.string().uuid().nullable().optional().default(null),
          countryCode: z.string().min(2).max(10).transform((s) => s.toUpperCase()),
          direction: z.enum(['INBOUND', 'OUTBOUND']).default('OUTBOUND'),
          billingIncrementSec: z.number().int().min(1).max(300).default(60),
          telephonyPerMinMicros: z.number().int().min(0),
          aiVoicePerMinMicros: z.number().int().min(0),
          transcriptionPerMinMicros: z.number().int().min(0),
          providerCostPerMinMicros: z.number().int().min(0),
        })
        .parse(req.body);

      const existing = await prisma.telephonyRateCard.findFirst({
        where: {
          organizationId: input.organizationId,
          countryCode: input.countryCode,
          direction: input.direction,
        },
      });

      const saved = existing
        ? await prisma.telephonyRateCard.update({
            where: { id: existing.id },
            data: input,
          })
        : await prisma.telephonyRateCard.create({ data: input });

      await prisma.auditLog.create({
        data: {
          organizationId: input.organizationId,
          userId: req.auth!.userId,
          action: 'TELEPHONY_RATE_CARD_SAVED',
          resource: 'TelephonyRateCard',
          resourceId: saved.id,
          details: input,
        },
      });

      res.status(existing ? 200 : 201).json({ success: true, data: saved });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.delete(
  '/rate-cards/:id',
  requireAdminPermission('admin:billing:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.telephonyRateCard.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!existing) throw new NotFoundError('TelephonyRateCard');
      await prisma.telephonyRateCard.delete({ where: { id: existing.id } });
      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'TELEPHONY_RATE_CARD_DELETED',
          resource: 'TelephonyRateCard',
          resourceId: existing.id,
          details: { countryCode: existing.countryCode, direction: existing.direction },
        },
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

/** Numbers customers want to show when they call. Waiting ones first. */
adminTelephonyRouter.get(
  '/numbers',
  requireAdminPermission('admin:orgs:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const limit = 50;
      const [numbers, total] = await Promise.all([
        prisma.phoneNumber.findMany({
          orderBy: [{ verifiedCallerId: 'asc' }, { createdAt: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.phoneNumber.count(),
      ]);
      const orgs = await prisma.organization.findMany({
        where: { id: { in: numbers.map((n) => n.organizationId) } },
        select: { id: true, name: true },
      });
      const names = new Map(orgs.map((o) => [o.id, o.name]));
      const receptionists = await loadReceptionists({
        enabled: true,
        phoneNumberId: { in: numbers.map((n) => n.id) },
      });
      const answering = new Map(
        receptionists.map((r) => [r.phoneNumberId, whyNotAnswering(r) ?? r.lineError ?? (r.lineNumber ? 'Live' : 'Being connected…')])
      );
      res.json({
        success: true,
        data: numbers.map((n) => ({
          id: n.id,
          e164Number: n.e164Number,
          friendlyName: n.friendlyName,
          status: n.status,
          verifiedCallerId: n.verifiedCallerId,
          createdAt: n.createdAt,
          organizationId: n.organizationId,
          organizationName: names.get(n.organizationId) ?? '',
          receptionist: answering.get(n.id) ?? null,
        })),
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.patch(
  '/numbers/:id',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { verified } = z.object({ verified: z.boolean() }).parse(req.body);
      const number = await prisma.phoneNumber.findUnique({ where: { id: String(req.params.id) } });
      if (!number) throw new NotFoundError('PhoneNumber');
      // Otherwise one customer could get the calls of another
      const holder = verified
        ? await prisma.phoneNumber.findFirst({
            where: {
              e164Number: number.e164Number,
              verifiedCallerId: true,
              organizationId: { not: number.organizationId },
            },
            select: { organizationId: true },
          })
        : null;
      if (holder) {
        const org = await prisma.organization.findUnique({
          where: { id: holder.organizationId },
          select: { name: true },
        });
        throw new AppError(
          409,
          'NUMBER_HELD_BY_OTHER',
          `This number is approved for ${org?.name ?? 'another customer'}. Withdraw that approval first.`
        );
      }
      await prisma.phoneNumber.update({ where: { id: number.id }, data: { verifiedCallerId: verified } });
      await prisma.auditLog.create({
        data: {
          organizationId: number.organizationId,
          userId: req.auth!.userId,
          action: verified ? 'PHONE_NUMBER_VERIFIED' : 'PHONE_NUMBER_UNVERIFIED',
          resource: 'PhoneNumber',
          resourceId: number.id,
          details: { e164Number: number.e164Number },
        },
      });
      await syncNumber(number.id);
      res.json({ success: true, data: { id: number.id, verifiedCallerId: verified } });
    } catch (err) {
      next(err);
    }
  }
);

/** What the AI receptionists do, without what callers said: that belongs to the customer. */
adminTelephonyRouter.get('/receptionists', requireAdminPermission('admin:orgs:read'), async (_req, res, next) => {
  try {
    // shortcut: one page of everything, add paging when there are hundreds of receptionists
    const rows = await loadReceptionists({});
    const [orgs, calls] = await Promise.all([
      prisma.organization.findMany({
        where: { id: { in: rows.map((r) => r.organizationId) } },
        select: { id: true, name: true },
      }),
      prisma.$queryRaw<Array<{ id: string; calls: number; minutes: number; last: Date }>>`
        SELECT "metadataJson"->>'receptionistId' AS id, COUNT(*)::int AS calls,
               CEIL(SUM("durationSec") / 60.0)::int AS minutes, MAX("startedAt") AS last
        FROM "CallSession"
        WHERE "direction" = 'INBOUND' AND "startedAt" > NOW() - INTERVAL '7 days'
          AND "metadataJson"->>'receptionistId' IS NOT NULL
        GROUP BY 1`,
    ]);
    const names = new Map(orgs.map((o) => [o.id, o.name]));
    const usage = new Map(calls.map((c) => [c.id, c]));
    res.json({
      success: true,
      data: rows.map((r) => {
        const problem = whyNotAnswering(r) ?? r.lineError ?? (r.lineNumber && r.published ? null : 'Being connected…');
        return {
          id: r.id,
          organizationId: r.organizationId,
          organizationName: names.get(r.organizationId) ?? '',
          businessName: r.businessName,
          number: r.phoneNumber?.e164Number ?? null,
          enabled: r.enabled,
          hasBackupPhone: Boolean(r.fallbackNumber),
          creditsRemaining: r.organization.subscription?.creditsRemaining ?? 0,
          problem,
          calls7d: usage.get(r.id)?.calls ?? 0,
          minutes7d: usage.get(r.id)?.minutes ?? 0,
          lastCallAt: usage.get(r.id)?.last ?? null,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

/** Turns one on or off, or connects it to the voice server again. */
adminTelephonyRouter.patch(
  '/receptionists/:id',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const { enabled } = z.object({ enabled: z.boolean().optional() }).parse(req.body);
      const existing = await prisma.receptionist.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('Inbound calls setup');
      if (enabled === undefined) await republishReceptionists({ id });
      else await prisma.receptionist.update({ where: { id }, data: { enabled } });
      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: enabled === undefined ? 'ADMIN_RECEPTIONIST_RECONNECTED' : 'ADMIN_RECEPTIONIST_SWITCHED',
          resource: 'Receptionist',
          resourceId: id,
          details: enabled === undefined ? {} : { enabled },
        },
      });
      await syncReceptionist(id);
      res.json({ success: true, data: { id } });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.get(
  '/policies',
  requireAdminPermission('admin:orgs:read'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const policies = await prisma.callingPolicy.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 200,
      });
      res.json({ success: true, data: policies });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.patch(
  '/policies/:workspaceId',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      const existing = await prisma.callingPolicy.findUnique({ where: { workspaceId } });
      if (!existing) throw new NotFoundError('CallingPolicy');

      const input = z
        .object({
          allowedCountries: z.array(z.string().length(2)).optional(),
          maxConcurrentCalls: z.number().int().min(1).max(100).optional(),
          maxCallDurationSec: z.number().int().min(60).max(7200).optional(),
          dailyCallLimit: z.number().int().min(1).max(100000).optional(),
          dailySpendLimitCents: z.number().int().min(0).optional(),
          recordingEnabled: z.boolean().optional(),
          recordingRetentionDays: z.number().int().min(7).max(3650).optional(),
          aiVoiceCallingEnabled: z.boolean().optional(),
          outboundCallingDisabled: z.boolean().optional(),
        })
        .parse(req.body);

      const updated = await prisma.callingPolicy.update({
        where: { id: existing.id },
        data: input,
      });

      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'TELEPHONY_POLICY_UPDATED',
          resource: 'CallingPolicy',
          resourceId: existing.id,
          details: { workspaceId, patch: input },
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminTelephonyRouter.post(
  '/emergency',
  requireAdminPermission('admin:orgs:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          action: z.enum([
            'DISABLE_ALL_OUTBOUND',
            'ENABLE_ALL_OUTBOUND',
            'DISABLE_ALL_AI_VOICE',
            'PAUSE_TENANT',
            'RESUME_TENANT',
            'DISABLE_SIP_TRUNK',
            'DISABLE_NUMBER',
            'STOP_QUEUED_DIALING',
            'TERMINATE_ACTIVE_CALL',
          ]),
          reason: z.string().min(4).max(500),
          targetId: z.string().uuid().optional(),
        })
        .parse(req.body);

      const result = await executeEmergencyControl({
        ...input,
        actorUserId: req.auth!.userId,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);
