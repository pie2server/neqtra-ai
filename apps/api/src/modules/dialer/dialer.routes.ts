import crypto from 'node:crypto';
import { Router } from 'express';
import { toE164 } from '../../lib/phone.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';
import {
  prisma,
  type CallDirection,
  CallDispositionType,
  CallLifecycleStatus,
  DialerQueueItemStatus,
} from '@neqtra/database';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '@neqtra/shared';
import { sanitizeCsvCell, sendCsv } from '../../lib/csv.js';
import { env } from '../../config/env.js';
import { enumFilter } from '../../lib/enum-filter.js';
import { assertOwnerIsMember } from '../../lib/members.js';
import { realtimeBus } from '../../lib/realtime.js';
import { assertVoiceOutboundEnabled } from '../../lib/voice-guard.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { asteriskAri, generateTurnCredentials } from './asterisk-ari.adapter.js';
import { ariEventSubscriber } from './asterisk-ari.events.js';
import { syncNumber, syncReceptionist } from '../receptionist/receptionist.service.js';
import { dograhAdapter } from './dograh.adapter.js';
import {
  normalizeE164,
  recordCallDisposition,
  transitionCallSession,
} from './call-state-machine.js';
import {
  assertMayCall,
  assertMayUseVoiceWorkflow,
  assertOwnsCallRecords,
  findVerifiedCallerId,
} from './call-rules.js';
import { byoSipTrunkAdapter } from './telephony-provider.adapter.js';
import { commitLeadImport, previewLeadImport } from './lead-import.service.js';
import {
  reserveNextQueueLead,
  startPowerDialerSession,
  syncSequenceLeadsToDialer,
} from './power-dialer.service.js';
import {
  assertCommercialSafeVoiceId,
  bookVoiceCalendarMeeting,
  buildSafeVoiceAgentPrompt,
  checkVoiceCalendarAvailability,
  getVoiceProviderCatalog,
  handleVoiceOptOut,
  initiateAiVoiceCall,
  syncActiveDograhCallsForWorkspace,
} from './ai-voice-dialer.service.js';
import {
  deleteCallRecording,
  isRecordingStorageConfigured,
  issueRecordingPlaybackUrl,
  issueRecordingUploadUrl,
  registerCallRecording,
} from './recording-storage.service.js';
import {
  analyzeCallTranscript,
  generatePostCallFollowUp,
  saveCallTranscript,
  transcribeCallWithWhisper,
} from './call-intelligence.service.js';
import {
  DIALER_WEBHOOK_EVENTS,
  dispatchDialerWebhookEvent,
  syncCallToExternalCrm,
  syncCallToUnifiedInbox,
} from './integrations-sync.service.js';
import {
  hangUpCall,
  getSmartDialerAnalytics,
  reconcileCallBilling,
} from './analytics-billing.service.js';

export const dialerRouter = Router();

dialerRouter.use(requireAuth, requireTenantContext);

const DISPOSITIONS = [
  'INTERESTED',
  'NOT_INTERESTED',
  'QUALIFIED',
  'MEETING_BOOKED',
  'CALLBACK_REQUESTED',
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'VOICEMAIL',
  'DO_NOT_CALL',
  'EXISTING_CUSTOMER',
  'FOLLOW_UP_REQUIRED',
] as const;

async function assertTenantOwnsChannel(
  req: AuthenticatedRequest,
  channelId: string
): Promise<void> {
  const { organizationId, workspaceId } = req.tenant!;
  const owned = await prisma.callSession.findFirst({
    where: {
      organizationId,
      ...(workspaceId ? { workspaceId } : {}),
      providerCallId: channelId,
    },
    select: { id: true },
  });
  if (!owned) {
    throw new ForbiddenError('Channel does not belong to your organization or workspace.');
  }
}

function csvSafeCell(value: string | number | null): string {
  // A phone number's + is kept; everything else a spreadsheet could run as a formula is not
  return /^\+[1-9]\d{6,14}$/.test(String(value)) ? `"${value}"` : sanitizeCsvCell(value);
}

async function getOrCreateCallingPolicy(organizationId: string, workspaceId: string) {
  return prisma.callingPolicy.upsert({
    where: { workspaceId },
    update: {},
    create: {
      organizationId,
      workspaceId,
      callingStartHour: 9,
      callingEndHour: 18,
      allowedCountries: ['US', 'CA', 'GB', 'IN'],
      maxConcurrentCalls: 3,
      maxCallDurationSec: 1800,
      dailyCallLimit: 500,
      dailySpendLimitCents: 10000,
      recordingEnabled: false,
      recordingConsentNotice: true,
      recordingRetentionDays: 90,
      aiVoiceCallingEnabled: false,
      outboundCallingDisabled: false,
    },
  });
}

// ── Health, SIP Credentials & Endpoints (Stage 2) ─────────────────────────────

dialerRouter.get(
  '/health',
  requirePermission('org:read'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const [ari, dograh] = await Promise.all([
        asteriskAri.verifyConnection(),
        dograhAdapter.verifyConnection(),
      ]);
      res.json({
        success: true,
        data: {
          asterisk: ari,
          dograh,
          events: ariEventSubscriber.getStatus(),
          webrtcSignalingUrl: process.env.SIP_WS_PUBLIC_URL || 'ws://127.0.0.1:8088/ws',
          sipDomain: process.env.SIP_DOMAIN || 'neqtra.local',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/sip-credentials',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      // The browser phone dials without passing through the call routes
      assertVoiceOutboundEnabled();
      const requestedExt = String(req.query.extension || '1001');
      const extension = requestedExt === '1002' ? '1002' : '1001';
      const password =
        process.env[`SIP_TEST_${extension}_PASSWORD`] ||
        (env.NODE_ENV === 'production' ? null : `neqtra_local_${extension}`);
      if (!password) {
        throw new AppError(422, 'BROWSER_PHONE_NOT_CONFIGURED', 'The browser phone is not set up on this server.');
      }

      const sipDomain = process.env.SIP_DOMAIN || 'neqtra.local';
      const wsServer = process.env.SIP_WS_PUBLIC_URL || 'ws://127.0.0.1:8088/ws';
      const userKey = `${req.tenant!.organizationId.slice(0, 8)}_${req.auth!.userId.slice(0, 8)}`;

      res.json({
        success: true,
        data: {
          wsServer,
          sipDomain,
          sipUri: `sip:${extension}@${sipDomain}`,
          authorizationUsername: extension,
          authorizationPassword: password,
          displayName: req.auth!.email,
          iceServers: generateTurnCredentials(userKey),
          localTestTargets: [
            { label: 'Echo Audio Test', target: '*43', description: 'Verifies microphone, speaker & DTLS-SRTP' },
            { label: 'Local Extension 1001', target: '1001', description: 'Browser-to-browser test peer' },
            { label: 'Local Extension 1002', target: '1002', description: 'Browser-to-browser test peer' },
          ],
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/endpoints',
  requirePermission('org:read'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const endpoints = await asteriskAri.getEndpointStatus();
      res.json({ success: true, data: endpoints });
    } catch (err) {
      next(err);
    }
  }
);

// ── Call Queue & Dialer Leads (Stage 3) ───────────────────────────────────────

dialerRouter.get(
  '/leads',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const search = String(req.query.search || '').trim();
      const tab = String(req.query.tab || 'dialer'); // dialer | sequence
      const queueStatus = enumFilter('queueStatus', DialerQueueItemStatus, req.query.queueStatus);
      const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 25));
      const sortBy = String(req.query.sortBy || 'createdAt');
      const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 'asc' : 'desc';

      const where = {
        organizationId,
        workspaceId,
        ...(tab === 'sequence' ? { sequenceId: { not: null } } : { sequenceId: null }),
        queueStatus: queueStatus ?? { not: DialerQueueItemStatus.REMOVED },
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: 'insensitive' as const } },
                { lastName: { contains: search, mode: 'insensitive' as const } },
                { phoneE164: { contains: search, mode: 'insensitive' as const } },
                { company: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };

      const orderField = ['firstName', 'company', 'lastContactedAt', 'createdAt'].includes(sortBy)
        ? sortBy
        : 'createdAt';

      const [rows, total] = await Promise.all([
        prisma.dialerLead.findMany({
          where,
          include: { list: { select: { id: true, name: true } } },
          orderBy: { [orderField]: sortDir },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.dialerLead.count({ where }),
      ]);

      res.json({
        success: true,
        data: rows,
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/leads',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const body = z
        .object({
          firstName: z.string().min(1),
          lastName: z.string().optional().default(''),
          phone: z.string().min(6),
          email: z.string().email().optional().or(z.literal('')),
          company: z.string().optional(),
          country: z.string().optional(),
          timezone: z.string().optional().default('UTC'),
          listName: z.string().optional(),
          contactId: z.string().uuid().optional(),
          leadId: z.string().uuid().optional(),
          consentStatus: z.enum(['UNKNOWN', 'GRANTED', 'REVOKED']).optional().default('UNKNOWN'),
          source: z.string().optional().default('MANUAL'),
        })
        .parse(req.body);

      const phoneE164 = normalizeE164(body.phone);
      await assertOwnsCallRecords({ organizationId, workspaceId }, body);

      const dnc = await prisma.doNotCallEntry.findUnique({
        where: { organizationId_phoneE164: { organizationId, phoneE164 } },
      });
      if (dnc) {
        throw new ConflictError(`Number ${phoneE164} is on the organization Do-Not-Call list.`);
      }

      let listId: string | undefined;
      if (body.listName?.trim()) {
        const existingList = await prisma.dialerList.findFirst({
          where: { organizationId, workspaceId, name: body.listName.trim() },
        });
        if (existingList) {
          listId = existingList.id;
        } else {
          const createdList = await prisma.dialerList.create({
            data: {
              organizationId,
              workspaceId,
              name: body.listName.trim(),
              source: body.source,
              createdById: req.auth!.userId,
            },
          });
          listId = createdList.id;
        }
      }

      const lead = await prisma.dialerLead.upsert({
        where: { workspaceId_phoneE164: { workspaceId, phoneE164 } },
        update: {
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          email: body.email || undefined,
          company: body.company || undefined,
          country: body.country || undefined,
          timezone: body.timezone,
          listId,
          queueStatus: 'QUEUED',
        },
        create: {
          organizationId,
          workspaceId,
          listId,
          contactId: body.contactId,
          leadId: body.leadId,
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          phoneE164,
          email: body.email || null,
          company: body.company || null,
          country: body.country || null,
          timezone: body.timezone,
          assignedSdrUserId: req.auth!.userId,
          consentStatus: body.consentStatus,
          source: body.source,
          queueStatus: 'QUEUED',
        },
      });

      res.status(201).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/leads/sync-crm',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const [contacts, dnc] = await Promise.all([
        prisma.contact.findMany({
          where: { organizationId, workspaceId, phone: { not: null }, deletedAt: null },
          select: { id: true, phone: true, firstName: true, lastName: true, email: true, company: true },
        }),
        prisma.doNotCallEntry.findMany({ where: { organizationId }, select: { phoneE164: true } }),
      ]);
      const dncSet = new Set(dnc.map((d) => d.phoneE164));

      const errors: Array<{ contactId: string; reason: string }> = [];
      const callable = contacts.flatMap((c) => {
        let phoneE164: string;
        try {
          phoneE164 = normalizeE164(c.phone!);
        } catch {
          errors.push({ contactId: c.id, reason: `Invalid phone: ${c.phone}` });
          return [];
        }
        if (dncSet.has(phoneE164)) {
          errors.push({ contactId: c.id, reason: `Blocked by DNC: ${phoneE164}` });
          return [];
        }
        return [
          {
            organizationId,
            workspaceId,
            contactId: c.id,
            firstName: c.firstName || c.email || 'Contact',
            lastName: c.lastName || '',
            phoneE164,
            email: c.email,
            company: c.company,
            assignedSdrUserId: req.auth!.userId,
            source: 'CRM',
            queueStatus: 'QUEUED' as const,
          },
        ];
      });
      // Numbers already in the dialer keep their place: called and removed ones must not come back
      const { count: imported } = await prisma.dialerLead.createMany({ data: callable, skipDuplicates: true });
      const skipped = contacts.length - imported;

      res.json({ success: true, data: { imported, skipped, errors: errors.slice(0, 100) } });
    } catch (err) {
      next(err);
    }
  }
);

const importRowSchema = z.object({
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  company: z.string().optional(),
  country: z.string().optional(),
  timezone: z.string().optional(),
  list_name: z.string().optional(),
  assigned_sdr: z.string().optional(),
  consent_status: z.string().optional(),
  source: z.string().optional(),
});

dialerRouter.post(
  '/leads/import-preview',
  requirePermission('leads:import'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          rows: z.array(importRowSchema).min(1).max(2000),
          defaultCountry: z.string().length(2).optional(),
          defaultListName: z.string().max(120).optional(),
          defaultSource: z.string().max(60).optional(),
        })
        .parse(req.body);

      const { preview } = await previewLeadImport({
        organizationId,
        workspaceId,
        ...input,
      });
      res.json({ success: true, data: preview });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/leads/import',
  requirePermission('leads:import'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          rows: z.array(importRowSchema).min(1).max(2000),
          defaultCountry: z.string().length(2).optional(),
          defaultListName: z.string().max(120).optional(),
          defaultSource: z.string().max(60).optional(),
        })
        .parse(req.body);

      const result = await commitLeadImport({
        organizationId,
        workspaceId,
        userId: req.auth!.userId,
        ...input,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/leads/sync-sequences',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await syncSequenceLeadsToDialer({
        organizationId,
        workspaceId,
        userId: req.auth!.userId,
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ── Sequential Power Dialer Sessions (Stage 4) ───────────────────────────────

dialerRouter.get(
  '/sessions/active',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const session = await prisma.dialerSession.findFirst({
        where: {
          organizationId,
          workspaceId,
          userId: req.auth!.userId,
          status: { in: ['ACTIVE', 'PAUSED'] },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!session) {
        res.json({ success: true, data: null });
        return;
      }

      const [currentItem, remainingCount] = await Promise.all([
        prisma.dialerQueueItem.findFirst({
          where: { dialerSessionId: session.id, status: { in: ['RESERVED', 'DIALING'] } },
          include: { dialerLead: true },
          orderBy: { position: 'asc' },
        }),
        prisma.dialerQueueItem.count({
          where: { dialerSessionId: session.id, status: 'QUEUED' },
        }),
      ]);

      res.json({ success: true, data: { session, currentItem, remainingCount } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/sessions',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          callerIdNumberId: z.string().uuid().optional(),
          listId: z.string().uuid().optional(),
        })
        .parse(req.body ?? {});

      const started = await startPowerDialerSession({
        organizationId,
        workspaceId,
        userId: req.auth!.userId,
        callerIdNumberId: input.callerIdNumberId,
        listId: input.listId,
        mode: 'POWER_DIALER',
      });
      res.status(201).json({ success: true, data: started });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/sessions/:id/next',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          markPreviousStatus: z.enum(['COMPLETED', 'SKIPPED', 'FAILED']).default('COMPLETED'),
        })
        .parse(req.body ?? {});

      const next = await reserveNextQueueLead({
        organizationId,
        workspaceId,
        sessionId: String(req.params.id),
        userId: req.auth!.userId,
        markPreviousStatus: input.markPreviousStatus,
      });
      res.json({ success: true, data: next });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/sessions/:id/pause',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.dialerSession.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          status: { in: ['ACTIVE', 'PAUSED'] },
        },
      });
      if (!existing) throw new NotFoundError('DialerSession');
      const updated = await prisma.dialerSession.update({
        where: { id: existing.id },
        data: { status: 'PAUSED', pausedAt: new Date() },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/sessions/:id/resume',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.dialerSession.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
          status: { in: ['ACTIVE', 'PAUSED'] },
        },
      });
      if (!existing) throw new NotFoundError('DialerSession');
      const updated = await prisma.dialerSession.update({
        where: { id: existing.id },
        data: { status: 'ACTIVE', pausedAt: null },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/sessions/:id/stop',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.dialerSession.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          userId: req.auth!.userId,
        },
      });
      if (!existing) throw new NotFoundError('DialerSession');
      const updated = await prisma.dialerSession.update({
        where: { id: existing.id },
        data: { status: 'STOPPED', endedAt: new Date() },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.patch(
  '/leads/assign',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          leadIds: z.array(z.string().uuid()).min(1),
          assignedSdrUserId: z.string().uuid().nullable(),
        })
        .parse(req.body);

      await assertOwnerIsMember(organizationId, input.assignedSdrUserId);
      const updated = await prisma.dialerLead.updateMany({
        where: { id: { in: input.leadIds }, organizationId, workspaceId },
        data: { assignedSdrUserId: input.assignedSdrUserId },
      });

      res.json({ success: true, data: { updatedCount: updated.count } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/leads/remove',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z.object({ leadIds: z.array(z.string().uuid()).min(1) }).parse(req.body);
      const updated = await prisma.dialerLead.updateMany({
        where: { id: { in: input.leadIds }, organizationId, workspaceId },
        data: { queueStatus: 'REMOVED' },
      });
      res.json({ success: true, data: { removedCount: updated.count } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/callbacks',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          dialerLeadId: z.string().uuid(),
          scheduledFor: z.string().datetime(),
          notes: z.string().max(1000).optional(),
        })
        .parse(req.body);

      const lead = await prisma.dialerLead.findFirst({
        where: { id: input.dialerLeadId, organizationId, workspaceId },
      });
      if (!lead) throw new NotFoundError('DialerLead');

      const scheduledDate = new Date(input.scheduledFor);
      const task = await prisma.$transaction(async (tx) => {
        const created = await tx.callbackTask.create({
          data: {
            organizationId,
            workspaceId,
            dialerLeadId: lead.id,
            assignedUserId: req.auth!.userId,
            scheduledFor: scheduledDate,
            notes: input.notes,
          },
        });
        await tx.dialerLead.update({
          where: { id: lead.id },
          data: { nextCallbackAt: scheduledDate },
        });
        return created;
      });

      void dispatchDialerWebhookEvent({
        organizationId,
        workspaceId,
        event: 'callback.scheduled',
        entityId: task.id,
        data: {
          callbackTaskId: task.id,
          dialerLeadId: lead.id,
          phoneE164: lead.phoneE164,
          scheduledFor: scheduledDate.toISOString(),
          notes: input.notes ?? null,
        },
      }).catch(() => {});

      res.status(201).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  }
);

// ── Calls, Manual Dialing & Call Logs (Stage 3) ───────────────────────────────

dialerRouter.post(
  '/calls',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          toNumber: z.string().min(6),
          callerIdNumberId: z.string().uuid(),
          dialerLeadId: z.string().uuid().optional(),
          contactId: z.string().uuid().optional(),
          mode: z.enum(['MANUAL', 'CLICK_TO_CALL', 'POWER_DIALER']).default('MANUAL'),
          idempotencyKey: z.string().min(4).max(120).optional(),
        })
        .parse(req.body);

      const toNumber = normalizeE164(input.toNumber);

      // Check workspace calling policy, kill switches, concurrency & daily caps
      const policy = await getOrCreateCallingPolicy(organizationId, workspaceId);
      if (policy.outboundCallingDisabled) {
        throw new ForbiddenError('Outbound calling is currently disabled for this workspace.');
      }

      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);
      const [activeCount, dailyCount] = await Promise.all([
        prisma.callSession.count({
          where: {
            organizationId,
            workspaceId,
            status: { in: ['QUEUED', 'VALIDATING', 'RESERVED', 'INITIATING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD'] },
          },
        }),
        prisma.callSession.count({
          where: { organizationId, workspaceId, createdAt: { gte: startOfDay } },
        }),
      ]);
      if (activeCount >= policy.maxConcurrentCalls) {
        throw new AppError(
          429,
          'MAX_CONCURRENT_CALLS_REACHED',
          `Workspace reached max concurrent call limit (${policy.maxConcurrentCalls}).`
        );
      }
      if (dailyCount >= policy.dailyCallLimit) {
        throw new AppError(
          429,
          'DAILY_CALL_LIMIT_REACHED',
          `Workspace reached daily call limit (${policy.dailyCallLimit}).`
        );
      }

      await assertOwnsCallRecords({ organizationId, workspaceId }, input);
      await assertMayCall({
        organizationId,
        workspaceId,
        phoneE164: toNumber,
        allowedCountries: policy.allowedCountries,
      });
      const callerNumber = await findVerifiedCallerId(organizationId, input.callerIdNumberId);

      // Prevent duplicate concurrent call to same number in this workspace
      const activeDup = await prisma.callSession.findFirst({
        where: {
          organizationId,
          workspaceId,
          toNumber,
          status: { in: ['QUEUED', 'VALIDATING', 'RESERVED', 'INITIATING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD'] },
        },
      });
      if (activeDup) {
        throw new ConflictError(`An active call to ${toNumber} is already in progress.`);
      }

      // Create persisted CallSession in VALIDATING -> INITIATING
      const idemKey = input.idempotencyKey ?? `call_${crypto.randomUUID()}`;
      const callSession = await prisma.callSession.create({
        data: {
          organizationId,
          workspaceId,
          dialerLeadId: input.dialerLeadId,
          contactId: input.contactId,
          userId: req.auth!.userId,
          direction: 'OUTBOUND',
          mode: input.mode,
          fromNumber: callerNumber.e164Number,
          toNumber,
          providerName: byoSipTrunkAdapter.providerName,
          idempotencyKey: idemKey,
          status: 'INITIATING',
        },
      });

      await prisma.callEvent.create({
        data: {
          organizationId,
          callSessionId: callSession.id,
          eventType: 'CALL_INITIATED',
          fromStatus: 'QUEUED',
          toStatus: 'INITIATING',
          providerEventId: `init:${callSession.id}`,
        },
      });

      // Originate real call via Asterisk ARI (never fake success when Asterisk is offline!)
      try {
        const originated = await byoSipTrunkAdapter.initiateCall({
          fromNumber: callerNumber.e164Number,
          toNumber,
          trunkName: callerNumber.sipTrunk?.name,
          callSessionId: callSession.id,
          maxDurationSec: policy.maxCallDurationSec,
        });

        const updated = await prisma.callSession.update({
          where: { id: callSession.id },
          data: { providerCallId: originated.providerCallId, status: 'RINGING' },
        });
        res.status(201).json({ success: true, data: updated });
      } catch (origErr) {
        const msg = origErr instanceof Error ? origErr.message : 'Telephony origination failed';
        await transitionCallSession({
          organizationId,
          callSessionId: callSession.id,
          toStatus: 'FAILED',
          eventType: 'CALL_ORIGINATION_FAILED',
          providerEventId: `fail:${callSession.id}`,
          failureReason: msg,
        });
        throw origErr;
      }
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/calls',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      await syncActiveDograhCallsForWorkspace(organizationId, workspaceId).catch(() => {});

      const status = enumFilter('status', CallLifecycleStatus, req.query.status);
      const disposition = enumFilter('disposition', CallDispositionType, req.query.disposition);
      const direction = String(req.query.direction || 'ALL');
      const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 25));

      const where = {
        organizationId,
        workspaceId,
        status,
        disposition,
        ...(direction === 'INBOUND' || direction === 'OUTBOUND'
          ? { direction: direction as CallDirection }
          : {}),
      };

      const [rows, total] = await Promise.all([
        prisma.callSession.findMany({
          where,
          include: {
            recordings: { where: { deletedAt: null }, select: { id: true, durationSec: true } },
            transcript: { select: { id: true, language: true } },
            summary: { select: { id: true, summaryText: true, detectedIntent: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.callSession.count({ where }),
      ]);

      res.json({
        success: true,
        data: rows,
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/cancel',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const existing = await prisma.callSession.findFirst({
        where: { id: String(req.params.id), organizationId, workspaceId },
      });
      if (!existing) throw new NotFoundError('CallSession');
      if (existing.endedAt) throw new ConflictError('This call has already ended.');
      await hangUpCall(existing);

      const now = new Date();
      const durationSec =
        existing.durationSec ||
        Math.max(0, Math.round((now.getTime() - existing.startedAt.getTime()) / 1000));

      const [updated] = await prisma.$transaction([
        prisma.callSession.update({
          where: { id: existing.id },
          data: {
            status: 'CANCELLED',
            endedAt: existing.endedAt ?? now,
            durationSec,
          },
        }),
        prisma.voiceAgentExecution.updateMany({
          where: { callSessionId: existing.id },
          data: {
            status: 'CANCELLED',
          },
        }),
      ]);

      realtimeBus.emit(organizationId, 'dialer.call.updated', {
        callSessionId: updated.id,
        workspaceId,
        status: updated.status,
        mode: updated.mode,
      });

      res.json({ success: true, data: { cancelled: true, call: updated } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/calls/export',
  requirePermission('leads:export'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const header = 'id,direction,mode,from,to,status,disposition,duration_sec,billable_sec,provider,started_at,ended_at';
      await sendCsv(
        res,
        'neqtra-call-logs.csv',
        header,
        (page) =>
          prisma.callSession.findMany({
            where: { organizationId, workspaceId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...page,
          }),
        (c) =>
          [
          c.id,
          c.direction,
          c.mode,
          c.fromNumber,
          c.toNumber,
          c.status,
          c.disposition ?? '',
          c.durationSec,
          c.billableSec,
          c.providerName,
          c.startedAt.toISOString(),
          c.endedAt?.toISOString() ?? '',
        ].map(csvSafeCell)
      );
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/calls/:id',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const call = await prisma.callSession.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
        },
        include: {
          events: { orderBy: { occurredAt: 'asc' } },
          dispositions: { orderBy: { createdAt: 'desc' } },
          recordings: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
          transcript: true,
          summary: true,
        },
      });
      if (!call) throw new NotFoundError('CallSession');
      res.json({ success: true, data: call });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/disposition',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          disposition: z.enum(DISPOSITIONS),
          notes: z.string().max(2000).optional(),
        })
        .parse(req.body);

      const result = await recordCallDisposition({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        disposition: input.disposition,
        notes: input.notes,
        userId: req.auth!.userId,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:channelId/hangup',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const channelId = z.string().min(1).max(120).parse(req.params.channelId);
      await assertTenantOwnsChannel(req, channelId);
      await asteriskAri.hangupCall(channelId);
      res.json({ success: true, data: { channelId, state: 'HUNGUP' } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:channelId/hold',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const channelId = z.string().min(1).max(120).parse(req.params.channelId);
      await assertTenantOwnsChannel(req, channelId);
      await asteriskAri.holdCall(channelId);
      res.json({ success: true, data: { channelId, state: 'ON_HOLD' } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:channelId/resume',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const channelId = z.string().min(1).max(120).parse(req.params.channelId);
      await assertTenantOwnsChannel(req, channelId);
      await asteriskAri.resumeCall(channelId);
      res.json({ success: true, data: { channelId, state: 'IN_PROGRESS' } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:channelId/transfer',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const channelId = z.string().min(1).max(120).parse(req.params.channelId);
      await assertTenantOwnsChannel(req, channelId);
      const { targetEndpoint } = z
        .object({
          // Extensions only: an outside number would skip the caller ID, country and Do-Not-Call rules
          targetEndpoint: z.string().regex(/^PJSIP\/\d{3,6}$/, 'Calls can only be transferred to an extension'),
        })
        .parse(req.body);
      await asteriskAri.transferCall(channelId, targetEndpoint);
      res.json({ success: true, data: { channelId, targetEndpoint, state: 'TRANSFERRING' } });
    } catch (err) {
      next(err);
    }
  }
);

// ── Your Numbers (Verified BYO SIP Trunk Numbers) ─────────────────────────────

dialerRouter.get(
  '/numbers',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const numbers = await prisma.phoneNumber.findMany({
        where: {
          organizationId,
          ...(workspaceId ? { OR: [{ workspaceId }, { workspaceId: null }] } : {}),
        },
        include: {
          sipTrunk: { select: { id: true, name: true, sipHost: true, enabled: true } },
          assignments: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: numbers });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/numbers',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const input = z
        .object({
          e164Number: z.string().min(6),
          friendlyName: z.string().min(2).max(120),
          countryCode: z.string().length(2).optional(),
          inboundEnabled: z.boolean().default(true),
          outboundEnabled: z.boolean().default(true),
        })
        .parse(req.body);

      const e164Number = toE164(input.e164Number);
      if (!e164Number || !parsePhoneNumberFromString(e164Number)?.isPossible()) {
        throw new AppError(422, 'INVALID_PHONE_NUMBER', 'Enter the full number with its country code, like +91 80 4000 1234.');
      }

      const created = await prisma.phoneNumber.create({
        data: {
          organizationId,
          workspaceId: workspaceId ?? null,
          e164Number,
          friendlyName: input.friendlyName.trim(),
          countryCode: (input.countryCode ?? parsePhoneNumberFromString(e164Number)?.country ?? 'US').toUpperCase(),
          inboundEnabled: input.inboundEnabled,
          outboundEnabled: input.outboundEnabled,
          status: 'ACTIVE',
        },
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.patch(
  '/numbers/:id',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.phoneNumber.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('PhoneNumber');

      const input = z
        .object({
          friendlyName: z.string().min(2).max(120).optional(),
          inboundEnabled: z.boolean().optional(),
          outboundEnabled: z.boolean().optional(),
          status: z.enum(['ACTIVE', 'DISABLED']).optional(),
        })
        .parse(req.body);

      const updated = await prisma.phoneNumber.update({
        where: { id: existing.id },
        data: input,
      });
      await syncNumber(existing.id);
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.delete(
  '/numbers/:id',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.phoneNumber.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('PhoneNumber');

      const answering = await prisma.receptionist.findMany({
        where: { phoneNumberId: existing.id },
        select: { id: true },
      });
      await prisma.phoneNumber.delete({ where: { id: existing.id } });
      for (const { id } of answering) await syncReceptionist(id);
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// ── Dialer Settings (CallingPolicy) & Do-Not-Call List ────────────────────────

dialerRouter.get(
  '/settings',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const policy = await getOrCreateCallingPolicy(organizationId, workspaceId);
      res.json({ success: true, data: policy });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.patch(
  '/settings',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          callingStartHour: z.number().int().min(0).max(23).optional(),
          callingEndHour: z.number().int().min(1).max(24).optional(),
          allowedCountries: z.array(z.string().length(2)).optional(),
          maxConcurrentCalls: z.number().int().min(1).max(50).optional(),
          maxCallDurationSec: z.number().int().min(60).max(7200).optional(),
          dailyCallLimit: z.number().int().min(1).max(50000).optional(),
          recordingEnabled: z.boolean().optional(),
          recordingConsentNotice: z.boolean().optional(),
          recordingRetentionDays: z.number().int().min(7).max(3650).optional(),
          aiVoiceCallingEnabled: z.boolean().optional(),
          defaultCallerIdNumberId: z.string().uuid().nullable().optional(),
        })
        .parse(req.body);

      if (input.defaultCallerIdNumberId) {
        const own = await prisma.phoneNumber.count({
          where: { id: input.defaultCallerIdNumberId, organizationId },
        });
        if (!own) throw new NotFoundError('PhoneNumber');
      }
      const existing = await getOrCreateCallingPolicy(organizationId, workspaceId);
      const updated = await prisma.callingPolicy.update({
        where: { id: existing.id },
        data: input,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/dnc',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const entries = await prisma.doNotCallEntry.findMany({
        where: { organizationId: req.tenant!.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      res.json({ success: true, data: entries });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/dnc',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          phone: z.string().min(6),
          reason: z.string().max(300).optional().default('MANUAL_SUPPRESSION'),
        })
        .parse(req.body);
      const phoneE164 = normalizeE164(input.phone);

      const entry = await prisma.doNotCallEntry.upsert({
        where: {
          organizationId_phoneE164: {
            organizationId: req.tenant!.organizationId,
            phoneE164,
          },
        },
        update: { reason: input.reason, addedById: req.auth!.userId },
        create: {
          organizationId: req.tenant!.organizationId,
          workspaceId: req.tenant!.workspaceId ?? null,
          phoneE164,
          reason: input.reason,
          source: 'MANUAL',
          addedById: req.auth!.userId,
        },
      });
      res.status(201).json({ success: true, data: entry });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.delete(
  '/dnc/:id',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.doNotCallEntry.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('DoNotCallEntry');
      await prisma.doNotCallEntry.delete({ where: { id: existing.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// ── Stage 5: Dograh AI Voice Agents, AI Calling & Calendar Tools ─────────────

dialerRouter.get(
  '/voice-providers',
  requirePermission('org:read'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const catalog = getVoiceProviderCatalog();
      const health = await dograhAdapter.verifyConnection();
      res.json({
        success: true,
        data: {
          ...catalog,
          dograhHealth: health,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/dograh/workflows',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const [workflows, agents] = await Promise.all([
        dograhAdapter.listWorkflows(),
        prisma.voiceAgent.findMany({
          where: { organizationId: req.tenant!.organizationId, dograhWorkflowId: { not: null } },
          select: { dograhWorkflowId: true },
        }),
      ]);
      const own = new Set(agents.map((a) => a.dograhWorkflowId));
      res.json({
        success: true,
        data: req.auth!.isPlatformAdmin
          ? workflows
          : workflows.filter((w) => own.has((w as { id?: number }).id ?? null)),
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/voice-agents',
  requirePermission('agents:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const agents = await prisma.voiceAgent.findMany({
        where: { organizationId, workspaceId },
        include: {
          versions: { orderBy: { version: 'desc' }, take: 5 },
          _count: { select: { executions: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ success: true, data: agents });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/voice-agents',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          name: z.string().min(2).max(120),
          dograhWorkflowId: z.coerce.number().int().positive().nullable().optional(),
          language: z.string().min(2).max(20).default('en-US'),
          voiceProvider: z.string().min(2).max(60).default('piper'),
          voiceId: z.string().min(2).max(120).default('en_US-lessac-medium'),
          sttProvider: z.string().min(2).max(60).default('faster-whisper'),
          llmProvider: z.string().min(2).max(60).default('neqtra-gateway'),
          systemScript: z.string().max(4000).default(''),
          enabled: z.boolean().default(false),
        })
        .parse(req.body);

      assertCommercialSafeVoiceId(input.voiceId);
      await assertMayUseVoiceWorkflow(req, input.dograhWorkflowId);

      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      });

      const safePrompt = buildSafeVoiceAgentPrompt({
        agentName: input.name,
        companyName: org?.name ?? 'Neqtra AI Customer',
        script: input.systemScript,
        language: input.language,
      });

      const created = await prisma.voiceAgent.create({
        data: {
          organizationId,
          workspaceId,
          name: input.name.trim(),
          dograhWorkflowId: input.dograhWorkflowId ?? null,
          language: input.language,
          voiceProvider: input.voiceProvider,
          voiceId: input.voiceId,
          sttProvider: input.sttProvider,
          llmProvider: input.llmProvider,
          systemScript: input.systemScript,
          enabled: input.enabled,
          versions: {
            create: {
              version: 1,
              configJson: { ...input, safePrompt },
              publishedAt: input.enabled ? new Date() : null,
            },
          },
        },
        include: { versions: true },
      });
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.patch(
  '/voice-agents/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const existing = await prisma.voiceAgent.findFirst({
        where: { id: String(req.params.id), organizationId, ...(workspaceId ? { workspaceId } : {}) },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      if (!existing) throw new NotFoundError('VoiceAgent');

      const input = z
        .object({
          name: z.string().min(2).max(120).optional(),
          dograhWorkflowId: z.coerce.number().int().positive().nullable().optional(),
          language: z.string().min(2).max(20).optional(),
          voiceProvider: z.string().min(2).max(60).optional(),
          voiceId: z.string().min(2).max(120).optional(),
          sttProvider: z.string().min(2).max(60).optional(),
          llmProvider: z.string().min(2).max(60).optional(),
          systemScript: z.string().max(4000).optional(),
          enabled: z.boolean().optional(),
        })
        .parse(req.body);

      if (input.voiceId) assertCommercialSafeVoiceId(input.voiceId);
      await assertMayUseVoiceWorkflow(req, input.dograhWorkflowId);
      const nextVersion = (existing.versions[0]?.version ?? 0) + 1;
      const mergedName = input.name ?? existing.name;
      const mergedLang = input.language ?? existing.language;
      const mergedScript = input.systemScript ?? existing.systemScript;
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      });

      const updated = await prisma.$transaction(async (tx) => {
        const agent = await tx.voiceAgent.update({
          where: { id: existing.id },
          data: input,
        });
        await tx.voiceAgentVersion.create({
          data: {
            voiceAgentId: existing.id,
            version: nextVersion,
            configJson: {
              ...input,
              safePrompt: buildSafeVoiceAgentPrompt({
                agentName: mergedName,
                companyName: org?.name ?? 'Neqtra AI Customer',
                script: mergedScript,
                language: mergedLang,
              }),
            },
            publishedAt: agent.enabled ? new Date() : null,
          },
        });
        return agent;
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.delete(
  '/voice-agents/:id',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.voiceAgent.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('VoiceAgent');
      await prisma.voiceAgent.delete({ where: { id: existing.id } });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/voice-agents/:id/sync-dograh',
  requirePermission('agents:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.voiceAgent.findFirst({
        where: { id: String(req.params.id), organizationId: req.tenant!.organizationId },
      });
      if (!existing) throw new NotFoundError('VoiceAgent');

      const created = await dograhAdapter.createWorkflowDefinition({
        name: existing.name,
        systemPrompt: existing.systemScript,
        language: existing.language,
      });

      const updated = await prisma.voiceAgent.update({
        where: { id: existing.id },
        data: { dograhWorkflowId: created.id },
      });

      res.status(201).json({
        success: true,
        data: {
          voiceAgent: updated,
          dograhWorkflow: created,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/ai-calls',
  requirePermission('agents:activate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          voiceAgentId: z.string().uuid(),
          toNumber: z.string().min(6),
          callerIdNumberId: z.string().uuid(),
          dialerLeadId: z.string().uuid().optional(),
          telephonyConfigurationId: z.coerce.number().int().positive().nullable().optional(),
          fromPhoneNumberId: z.coerce.number().int().positive().nullable().optional(),
          leadTimezone: z.string().optional(),
        })
        .parse(req.body);

      // These pick a line on the shared voice server, which could belong to another customer
      if ((input.telephonyConfigurationId || input.fromPhoneNumberId) && !req.auth!.isPlatformAdmin) {
        throw new ForbiddenError('The phone line for AI calls is chosen by our team.');
      }
      await assertOwnsCallRecords({ organizationId, workspaceId }, input);

      const result = await initiateAiVoiceCall({
        organizationId,
        workspaceId,
        userId: req.auth!.userId,
        ...input,
      });

      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/ai-calls/:callSessionId/sync',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      const execution = await prisma.voiceAgentExecution.findFirst({
        where: {
          callSessionId: String(req.params.callSessionId),
          organizationId,
          ...(workspaceId ? { workspaceId } : {}),
        },
        include: { voiceAgent: { select: { dograhWorkflowId: true } } },
      });
      if (!execution || !execution.dograhRunId || !execution.voiceAgent.dograhWorkflowId) {
        throw new NotFoundError('VoiceAgentExecution with Dograh run reference');
      }

      const run = await dograhAdapter.getWorkflowRun(
        execution.voiceAgent.dograhWorkflowId,
        execution.dograhRunId
      );

      const nextStatus = run.is_completed ? 'COMPLETED' : 'IN_PROGRESS';
      await prisma.voiceAgentExecution.update({
        where: { id: execution.id },
        data: { status: nextStatus },
      });

      if (run.is_completed && execution.callSessionId) {
        await transitionCallSession({
          organizationId,
          callSessionId: execution.callSessionId,
          toStatus: 'COMPLETED',
          eventType: 'DOGRAH_RUN_COMPLETED',
          providerEventId: `dograh_done:${run.id}`,
          payload: { transcriptUrl: run.transcript_url ?? null, recordingUrl: run.recording_url ?? null },
        });
      }

      res.json({ success: true, data: { status: nextStatus, dograhRun: run } });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/ai-calls/:callSessionId/opt-out',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const { reason } = z.object({ reason: z.string().max(400).optional() }).parse(req.body ?? {});
      const updated = await handleVoiceOptOut({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.callSessionId),
        userId: req.auth!.userId,
        reason,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/voice-tools/availability',
  requirePermission('meetings:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await checkVoiceCalendarAvailability({
        workspaceId,
        daysAhead: Math.min(60, Math.max(1, Math.floor(Number(req.query.daysAhead)) || 5)),
        durationMin: Math.min(480, Math.max(5, Math.floor(Number(req.query.durationMin)) || 30)),
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/voice-tools/book-meeting',
  requirePermission('meetings:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          title: z.string().min(2).max(160),
          startIso: z.string().datetime(),
          endIso: z.string().datetime(),
          timezone: z.string().default('UTC'),
          guestName: z.string().min(1).max(120),
          guestEmail: z.string().email(),
          notes: z.string().max(1000).optional(),
          leadId: z.string().uuid().nullable().optional(),
          callSessionId: z.string().uuid().nullable().optional(),
        })
        .parse(req.body);

      const result = await bookVoiceCalendarMeeting({
        organizationId,
        workspaceId,
        ...input,
        actorId: req.auth!.userId,
      });

      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ── Stage 6: Call Recording, Transcription & AI Call Intelligence ────────────

dialerRouter.get(
  '/recording-status',
  requirePermission('org:read'),
  async (_req: AuthenticatedRequest, res) => {
    res.json({
      success: true,
      data: {
        storageConfigured: isRecordingStorageConfigured(),
        whisperConfigured: Boolean((process.env.WHISPER_SERVICE_URL || '').trim()),
      },
    });
  }
);

dialerRouter.post(
  '/calls/:id/recording/upload-url',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          ext: z.enum(['wav', 'ogg', 'mp3', 'gsm']).optional().default('wav'),
        })
        .parse(req.body ?? {});

      const result = await issueRecordingUploadUrl({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        ext: input.ext,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/recording',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          storageKey: z.string().min(10).max(500),
          mimeType: z.string().min(3).max(80).optional(),
          sizeBytes: z.number().int().min(0).optional(),
          durationSec: z.number().int().min(0).optional(),
          consentVerified: z.boolean(),
        })
        .parse(req.body);

      const rec = await registerCallRecording({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        durationSec: input.durationSec,
        consentVerified: input.consentVerified,
        actorUserId: req.auth!.userId,
      });

      res.status(201).json({ success: true, data: rec });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/calls/:id/recording/playback-url',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await issueRecordingPlaybackUrl({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        actorUserId: req.auth!.userId,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.delete(
  '/calls/:id/recording/:recordingId',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await deleteCallRecording({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        recordingId: String(req.params.recordingId),
        actorUserId: req.auth!.userId,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/transcribe',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const transcript = await transcribeCallWithWhisper({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
      });

      res.status(201).json({ success: true, data: transcript });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/transcript',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          provider: z.string().min(2).max(60).default('authorized-upload'),
          language: z.string().min(2).max(20).optional().default('en'),
          fullText: z.string().min(1).max(100_000),
          segments: z
            .array(
              z.object({
                speaker: z.string().min(1).max(60),
                startSec: z.number().min(0),
                endSec: z.number().min(0),
                text: z.string().min(1),
              })
            )
            .optional(),
        })
        .parse(req.body);

      const transcript = await saveCallTranscript({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        provider: input.provider,
        language: input.language,
        fullText: input.fullText,
        segments: input.segments,
      });

      res.status(201).json({ success: true, data: transcript });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/analyze',
  requirePermission('agents:activate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const summary = await analyzeCallTranscript({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        actorUserId: req.auth!.userId,
      });

      res.status(201).json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/post-call-followup',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await generatePostCallFollowUp({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        actorUserId: req.auth!.userId,
      });

      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ── Local WebRTC Softphone Call History Recording (Tenant-Isolated) ──────────

dialerRouter.post(
  '/calls/webrtc-log',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          direction: z.enum(['OUTBOUND', 'INBOUND']).default('OUTBOUND'),
          fromNumber: z.string().trim().min(1).max(64),
          toNumber: z.string().trim().min(1).max(64),
          extension: z.string().trim().min(1).max(32).default('1001'),
        })
        .parse(req.body);

      const session = await prisma.callSession.create({
        data: {
          organizationId,
          workspaceId,
          userId: req.auth!.userId,
          direction: input.direction,
          mode: 'MANUAL',
          fromNumber: input.fromNumber,
          toNumber: input.toNumber,
          status: 'RINGING',
          startedAt: new Date(),
          metadataJson: {
            source: 'webrtc_local',
            extension: input.extension,
            pstnEnabled: false,
          },
        },
      });

      res.status(201).json({ success: true, data: session });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.patch(
  '/calls/:id/webrtc-complete',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          status: z.enum(['COMPLETED', 'FAILED', 'CANCELLED', 'BUSY', 'NO_ANSWER']).default('COMPLETED'),
          durationSec: z.coerce.number().int().min(0).max(86_400).default(0),
          answered: z.boolean().default(false),
          failureReason: z.string().trim().max(240).optional(),
        })
        .parse(req.body ?? {});

      const existing = await prisma.callSession.findFirst({
        // Browser test calls only: a real call must not be closed here with nothing to bill
        where: {
          id: String(req.params.id),
          organizationId,
          workspaceId,
          metadataJson: { path: ['source'], equals: 'webrtc_local' },
        },
      });
      if (!existing) throw new NotFoundError('CallSession');

      const now = new Date();
      const updated = await prisma.callSession.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          answeredAt: input.answered
            ? new Date(now.getTime() - input.durationSec * 1000)
            : existing.answeredAt,
          endedAt: now,
          durationSec: input.durationSec,
          billableSec: 0,
          failureReason: input.failureReason ?? null,
        },
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ── Stage 7: Unified Inbox PHONE Channel, CRM Sync & Signed n8n Webhooks ─────

dialerRouter.post(
  '/calls/:id/sync-inbox',
  requirePermission('inbox:reply'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await syncCallToUnifiedInbox({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        actorUserId: req.auth!.userId,
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/sync-crm',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const result = await syncCallToExternalCrm({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/webhook-events',
  requirePermission('integrations:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const recentDeliveries = await prisma.webhookDelivery.findMany({
        where: {
          organizationId,
          eventType: { in: [...DIALER_WEBHOOK_EVENTS] },
          endpoint: { workspaceId },
        },
        include: {
          endpoint: { select: { id: true, url: true, description: true, isEnabled: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });

      res.json({
        success: true,
        data: {
          supportedEvents: [...DIALER_WEBHOOK_EVENTS],
          recentDeliveries,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/dispatch-webhook',
  requirePermission('integrations:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({
          event: z.enum(DIALER_WEBHOOK_EVENTS),
        })
        .parse(req.body);

      const call = await prisma.callSession.findFirst({
        where: { id: String(req.params.id), organizationId, workspaceId },
        include: {
          summary: { select: { detectedIntent: true, leadInterest: true, summaryText: true } },
        },
      });
      if (!call) throw new NotFoundError('CallSession');

      const result = await dispatchDialerWebhookEvent({
        organizationId,
        workspaceId,
        event: input.event,
        entityId: `${call.id}:manual:${Date.now()}`,
        data: {
          callSessionId: call.id,
          direction: call.direction,
          mode: call.mode,
          fromNumber: call.fromNumber,
          toNumber: call.toNumber,
          status: call.status,
          disposition: call.disposition,
          durationSec: call.durationSec,
          summary: call.summary,
        },
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ── Stage 8: Analytics & Decimal-Safe Tariff Reconciliation ──────────────────

dialerRouter.get(
  '/analytics',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const days = Math.min(365, Math.max(1, Math.floor(Number(req.query.days)) || 30));
      const data = await getSmartDialerAnalytics({
        organizationId,
        workspaceId,
        days,
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.get(
  '/rate-cards',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const cards = await prisma.telephonyRateCard.findMany({
        where: {
          OR: [
            { organizationId: req.tenant!.organizationId },
            { organizationId: null },
          ],
        },
        orderBy: [{ organizationId: 'asc' }, { countryCode: 'asc' }, { direction: 'asc' }],
      });
      res.json({ success: true, data: cards });
    } catch (err) {
      next(err);
    }
  }
);

dialerRouter.post(
  '/calls/:id/reconcile-billing',
  requirePermission('workspace:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { organizationId, workspaceId } = req.tenant!;
      if (!workspaceId) throw new AppError(400, 'WORKSPACE_REQUIRED', 'X-Workspace-Id header is required.');

      const input = z
        .object({ countryCode: z.string().min(2).max(10).optional() })
        .parse(req.body ?? {});

      const result = await reconcileCallBilling({
        organizationId,
        workspaceId,
        callSessionId: String(req.params.id),
        countryCode: input.countryCode,
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);
