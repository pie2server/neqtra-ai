import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError, ValidationError } from '@neqtra/shared';
import { assertOwnerIsMember } from '../../lib/members.js';
import { toE164 } from '../../lib/phone.js';
import {
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { createContact } from '../../lib/contacts.js';
import { parseCsv, sanitizeCsvCell, sendCsv } from '../../lib/csv.js';
import { leadHappened } from '../workflows/events.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';
import { enrichLeadCompany } from './enrichment.service.js';

const leadAssigned = (lead: {
  id: string;
  contact: { firstName: string; lastName: string | null; company?: string | null };
}) => ({
  title: 'A lead was assigned to you',
  body: [`${lead.contact.firstName} ${lead.contact.lastName ?? ''}`.trim(), lead.contact.company]
    .filter(Boolean)
    .join(', '),
  linkUrl: `/app/leads/${lead.id}`,
});

/** Nothing to tell when people give themselves a lead. */
async function notifyLeadOwner(
  req: AuthenticatedRequest,
  workspaceId: string,
  ownerId: string | null,
  content: { title: string; body: string; linkUrl: string }
) {
  if (!ownerId || ownerId === req.auth!.userId) return;
  await notifyMembers({
    organizationId: req.tenant!.organizationId,
    workspaceId,
    userIds: [ownerId],
    exceptUserId: req.auth!.userId,
    type: 'TEAM',
    ...content,
  });
}

async function findStage(workspaceId: string, stageId: string) {
  const stage = await prisma.pipelineStage.findFirst({
    where: { id: stageId, pipeline: { workspaceId } },
  });
  if (!stage) throw new NotFoundError('PipelineStage');
  return stage;
}

export const leadsRouter = Router();

leadsRouter.use(requireAuth, requireTenantContext);

const createLeadSchema = z.object({
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().optional().nullable(),
  email: z.string().trim().email().toLowerCase().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  company: z.string().trim().optional().nullable(),
  website: z.string().trim().optional().nullable(),
  jobTitle: z.string().trim().optional().nullable(),
  country: z.string().trim().optional().nullable(),
  industry: z.string().trim().optional().nullable(),
  source: z.string().trim().default('manual'),
  score: z.coerce.number().int().min(0).max(100).default(0),
  status: z.string().trim().default('New'),
  stageId: z.string().uuid().optional().nullable(),
  ownerId: z.string().uuid().optional().nullable(),
  dealValueCents: z.coerce.number().int().min(0).default(0),
  expectedCloseDate: z.string().datetime().optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  tags: z.array(z.string().trim().min(1)).optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});

const updateLeadSchema = z.object({
  source: z.string().trim().optional(),
  score: z.coerce.number().int().min(0).max(100).optional(),
  status: z.string().trim().optional(),
  stageId: z.string().uuid().nullable().optional(),
  ownerId: z.string().uuid().nullable().optional(),
  dealValueCents: z.coerce.number().int().min(0).optional(),
  expectedCloseDate: z.string().datetime().nullable().optional(),
  lostReason: z.string().max(500).nullable().optional(),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
  contact: z
    .object({
      firstName: z.string().trim().min(1).optional(),
      lastName: z.string().trim().nullable().optional(),
      phone: z.string().trim().nullable().optional(),
      company: z.string().trim().nullable().optional(),
      jobTitle: z.string().trim().nullable().optional(),
      website: z.string().trim().nullable().optional(),
      country: z.string().trim().nullable().optional(),
    })
    .optional(),
});

async function resolveWorkspaceId(req: AuthenticatedRequest): Promise<string> {
  if (req.tenant?.workspaceId) return req.tenant.workspaceId;
  const firstWs = await prisma.workspace.findFirst({
    where: { organizationId: req.tenant!.organizationId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!firstWs) throw new NotFoundError('Workspace');
  return firstWs.id;
}

leadsRouter.get(
  '/',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId.trim() : '';
      const source = typeof req.query.source === 'string' ? req.query.source.trim() : '';
      const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
      const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

      const where: Prisma.LeadWhereInput = {
        organizationId: req.tenant!.organizationId,
        workspaceId,
        deletedAt: null,
        mergedIntoId: null,
        ...(status ? { status } : {}),
        ...(ownerId ? { ownerId: ownerId === 'unassigned' ? null : ownerId } : {}),
        ...(source ? { source } : {}),
        ...(search
          ? {
              contact: {
                OR: [
                  { firstName: { contains: search, mode: 'insensitive' } },
                  { lastName: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                  { company: { contains: search, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      };

      const orderBy: Prisma.LeadOrderByWithRelationInput =
        sortBy === 'score'
          ? { score: sortDir }
          : sortBy === 'dealValueCents'
            ? { dealValueCents: sortDir }
            : { createdAt: sortDir };

      const [leads, total] = await Promise.all([
        prisma.lead.findMany({
          where,
          include: {
            contact: true,
            stage: true,
            owner: { select: { id: true, fullName: true, email: true } },
            tags: { include: { tag: true } },
          },
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.lead.count({ where }),
      ]);

      res.json({
        success: true,
        data: leads,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = createLeadSchema.parse(req.body);
      if (!input.email && !input.phone) throw new ValidationError('Email or phone is required');
      const phoneE164 = toE164(input.phone);
      await assertOwnerIsMember(req.tenant!.organizationId, input.ownerId);
      const chosenStage = input.stageId ? await findStage(workspaceId, input.stageId) : null;

      // Find or create Contact in this workspace: by email, or by normalized phone when there is no email.
      let contact = input.email
        ? await prisma.contact.findFirst({ where: { workspaceId, email: input.email, deletedAt: null } })
        : phoneE164
          ? await prisma.contact.findFirst({
              where: { workspaceId, phoneE164, deletedAt: null },
              orderBy: { createdAt: 'asc' },
            })
          : null;
      if (!contact) {
        contact = await createContact({
          organizationId: req.tenant!.organizationId,
          workspaceId,
          firstName: input.firstName,
          lastName: input.lastName ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          phoneE164,
          company: input.company ?? null,
          website: input.website ?? null,
          jobTitle: input.jobTitle ?? null,
          country: input.country ?? null,
          industry: input.industry ?? null,
          source: input.source,
        });
      }

      // Resolve default stage if not provided
      let stageId = chosenStage?.id ?? null;
      let status = chosenStage?.name ?? input.status;
      if (!stageId) {
        const defaultPipeline = await prisma.pipeline.findFirst({
          where: { workspaceId, isDefault: true },
          include: { stages: { orderBy: { position: 'asc' }, take: 1 } },
        });
        if (defaultPipeline?.stages[0]) {
          stageId = defaultPipeline.stages[0].id;
          status = defaultPipeline.stages[0].name;
        }
      }

      const lead = await prisma.lead.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          contactId: contact.id,
          stageId,
          ownerId: input.ownerId ?? req.auth!.userId,
          source: input.source,
          score: input.score,
          status,
          dealValueCents: input.dealValueCents,
          expectedCloseDate: input.expectedCloseDate ? new Date(input.expectedCloseDate) : null,
          notes: input.notes ?? null,
          customFields: input.customFields as Prisma.InputJsonValue | undefined,
        },
        include: {
          contact: true,
          stage: true,
          owner: { select: { id: true, fullName: true, email: true } },
          tags: { include: { tag: true } },
        },
      });

      await notifyLeadOwner(req, workspaceId, lead.ownerId, leadAssigned(lead));

      if (input.tags?.length) {
        for (const tagName of input.tags) {
          const tag = await prisma.leadTag.upsert({
            where: { workspaceId_name: { workspaceId, name: tagName } },
            update: {},
            create: { organizationId: req.tenant!.organizationId, workspaceId, name: tagName },
          });
          await prisma.leadTagLink.upsert({
            where: { leadId_tagId: { leadId: lead.id, tagId: tag.id } },
            update: {},
            create: { leadId: lead.id, tagId: tag.id },
          });
        }
      }

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        leadId: lead.id,
        contactId: contact.id,
        eventType: 'LEAD_CREATED',
        title: `Lead created: ${contact.firstName} ${contact.lastName ?? ''}`.trim(),
        description: `Source: ${input.source} · Stage: ${status}`,
      });

      realtimeBus.emit(
        req.tenant!.organizationId,
        'lead.created',
        { leadId: lead.id, status: lead.status },
        workspaceId
      );
      void leadHappened(lead.id, 'lead.created');

      res.status(201).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/bulk',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          leadIds: z.array(z.string().uuid()).min(1),
          ownerId: z.string().uuid().nullable().optional(),
          status: z.string().trim().min(1).optional(),
        })
        .parse(req.body);

      await assertOwnerIsMember(req.tenant!.organizationId, input.ownerId);

      const data: Prisma.LeadUncheckedUpdateManyInput = {};
      if (input.ownerId !== undefined) data.ownerId = input.ownerId;
      if (input.status !== undefined) data.status = input.status;

      const where = {
        id: { in: input.leadIds },
        organizationId: req.tenant!.organizationId,
        workspaceId,
        deletedAt: null,
      };
      const assigned = input.ownerId
        ? await prisma.lead.count({
            where: { ...where, OR: [{ ownerId: null }, { ownerId: { not: input.ownerId } }] },
          })
        : 0;
      const result = await prisma.lead.updateMany({ where, data });

      if (input.ownerId && assigned) {
        await notifyLeadOwner(req, workspaceId, input.ownerId, {
          title:
            assigned === 1 ? 'A lead was assigned to you' : `${assigned} leads were assigned to you`,
          body: 'Open your leads to see what is new.',
          linkUrl: '/app/leads',
        });
      }
      res.json({ success: true, data: { updatedCount: result.count } });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  '/export',
  requirePermission('leads:export'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const header =
        'firstName,lastName,email,phone,company,jobTitle,source,score,status,dealValueUsd,ownerEmail';
      const esc = sanitizeCsvCell;

      await sendCsv(
        res,
        'neqtra-leads.csv',
        header,
        (page) =>
          prisma.lead.findMany({
            where: {
              organizationId: req.tenant!.organizationId,
              workspaceId,
              deletedAt: null,
              mergedIntoId: null,
            },
            include: { contact: true, owner: { select: { email: true } }, stage: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...page,
          }),
        (l) => [
          esc(l.contact.firstName),
          esc(l.contact.lastName),
          esc(l.contact.email),
          esc(l.contact.phone),
          esc(l.contact.company),
          esc(l.contact.jobTitle),
          esc(l.source),
          esc(l.score),
          esc(l.stage?.name ?? l.status),
          esc((l.dealValueCents / 100).toFixed(2)),
          esc(l.owner?.email),
        ]
      );
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/import',
  requirePermission('leads:import'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const body = z.object({ csv: z.string().min(1) }).parse(req.body);
      const lines = parseCsv(body.csv);
      if (lines.length < 2) {
        throw new ValidationError('CSV must contain a header row and at least one lead row');
      }

      const headers = lines[0].map((h) => h.toLowerCase());
      const emailIdx = headers.indexOf('email');
      if (emailIdx === -1) {
        throw new ValidationError('CSV must include an "email" column');
      }

      const defaultPipeline = await prisma.pipeline.findFirst({
        where: { workspaceId, isDefault: true },
        include: { stages: { orderBy: { position: 'asc' }, take: 1 } },
      });
      const firstStage = defaultPipeline?.stages[0];

      let imported = 0;
      let duplicatesDetected = 0;
      const errors: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i];
        const email = cols[emailIdx]?.toLowerCase();
        if (!email || !email.includes('@')) {
          errors.push(`Row ${i + 1}: invalid email`);
          continue;
        }

        const getCol = (name: string) => {
          const idx = headers.indexOf(name);
          return idx >= 0 ? cols[idx] || null : null;
        };

        let contact = await prisma.contact.findFirst({
          where: { workspaceId, email, deletedAt: null },
        });
        if (contact) {
          const existingLead = await prisma.lead.findFirst({
            where: { workspaceId, contactId: contact.id, deletedAt: null, mergedIntoId: null },
          });
          if (existingLead) {
            duplicatesDetected++;
            continue;
          }
        } else {
          contact = await createContact({
            organizationId: req.tenant!.organizationId,
            workspaceId,
            firstName: getCol('firstname') ?? getCol('first_name') ?? email.split('@')[0],
            lastName: getCol('lastname') ?? getCol('last_name'),
            email,
            phone: getCol('phone'),
            phoneE164: toE164(getCol('phone')),
            company: getCol('company'),
            jobTitle: getCol('jobtitle') ?? getCol('job_title'),
            source: getCol('source') ?? 'csv_import',
          });
        }

        await prisma.lead.create({
          data: {
            organizationId: req.tenant!.organizationId,
            workspaceId,
            contactId: contact.id,
            stageId: firstStage?.id ?? null,
            ownerId: req.auth!.userId,
            source: getCol('source') ?? 'csv_import',
            score: Number(getCol('score') ?? 0) || 0,
            status: firstStage?.name ?? 'New',
            dealValueCents: Math.round((Number(getCol('dealvalueusd') ?? 0) || 0) * 100),
          },
        });
        imported++;
      }

      res.status(201).json({
        success: true,
        data: { imported, duplicatesDetected, errors },
      });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  '/duplicates',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const leads = await prisma.lead.findMany({
        where: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          deletedAt: null,
          mergedIntoId: null,
        },
        include: { contact: true },
        orderBy: { createdAt: 'asc' },
      });

      const byEmail = new Map<string, typeof leads>();
      for (const lead of leads) {
        if (!lead.contact.email) continue; // phone-only contacts have no email to group by
        const key = lead.contact.email.toLowerCase();
        const arr = byEmail.get(key) ?? [];
        arr.push(lead);
        byEmail.set(key, arr);
      }

      const duplicateGroups = Array.from(byEmail.entries())
        .filter(([, group]) => group.length > 1)
        .map(([email, group]) => ({ email, leads: group }));

      res.json({ success: true, data: duplicateGroups });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/merge',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          primaryLeadId: z.string().uuid(),
          duplicateLeadId: z.string().uuid(),
        })
        .parse(req.body);

      if (input.primaryLeadId === input.duplicateLeadId) {
        throw new ValidationError('Primary and duplicate lead IDs must differ');
      }

      const [primary, duplicate] = await Promise.all([
        prisma.lead.findFirst({
          where: {
            id: input.primaryLeadId,
            organizationId: req.tenant!.organizationId,
            workspaceId,
            deletedAt: null,
          },
          include: { contact: true },
        }),
        prisma.lead.findFirst({
          where: {
            id: input.duplicateLeadId,
            organizationId: req.tenant!.organizationId,
            workspaceId,
            deletedAt: null,
          },
          include: { contact: true },
        }),
      ]);

      if (!primary || !duplicate) throw new NotFoundError('Lead');

      const merged = await prisma.$transaction(async (tx) => {
        await tx.internalNote.updateMany({
          where: { leadId: duplicate.id },
          data: { leadId: primary.id },
        });
        await tx.activityEvent.updateMany({
          where: { leadId: duplicate.id },
          data: { leadId: primary.id },
        });
        await tx.lead.update({
          where: { id: duplicate.id },
          data: { mergedIntoId: primary.id, deletedAt: new Date() },
        });
        const updatedPrimary = await tx.lead.update({
          where: { id: primary.id },
          data: {
            score: Math.max(primary.score, duplicate.score),
            dealValueCents: Math.max(primary.dealValueCents, duplicate.dealValueCents),
            notes: [primary.notes, duplicate.notes].filter(Boolean).join('\n\n') || null,
          },
          include: { contact: true, stage: true },
        });
        await tx.auditLog.create({
          data: {
            organizationId: req.tenant!.organizationId,
            userId: req.auth!.userId,
            action: 'LEAD_MERGED',
            resource: 'Lead',
            resourceId: primary.id,
            details: { mergedFromLeadId: duplicate.id },
          },
        });
        return updatedPrimary;
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        leadId: primary.id,
        contactId: primary.contactId,
        eventType: 'LEAD_MERGED',
        title: `Merged duplicate lead (${duplicate.contact.email ?? duplicate.contact.phone ?? 'no email'}) into this record`,
      });

      res.json({ success: true, data: merged });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  '/custom-fields',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const fields = await prisma.leadCustomField.findMany({
        where: { organizationId: req.tenant!.organizationId, workspaceId },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ success: true, data: fields });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/custom-fields',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          key: z
            .string()
            .trim()
            .regex(/^[a-z0-9_]+$/),
          label: z.string().trim().min(1).max(80),
          fieldType: z.enum(['text', 'number', 'date', 'select', 'boolean']).default('text'),
          options: z.array(z.string()).optional(),
          required: z.boolean().default(false),
        })
        .parse(req.body);

      const field = await prisma.leadCustomField.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId,
          ...input,
        },
      });
      res.status(201).json({ success: true, data: field });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  '/:id',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const lead = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: {
          contact: {
            include: {
              conversations: {
                orderBy: { lastMessageAt: 'desc' },
                include: {
                  messages: { orderBy: { createdAt: 'desc' }, take: 3 },
                },
              },
            },
          },
          stage: { include: { pipeline: true } },
          owner: { select: { id: true, fullName: true, email: true } },
          tags: { include: { tag: true } },
          internalNotes: {
            orderBy: { createdAt: 'desc' },
            include: { author: { select: { id: true, fullName: true, email: true } } },
          },
          followUps: { orderBy: { scheduledFor: 'asc' } },
          meetings: { orderBy: { startTime: 'desc' }, omit: { manageToken: true } },
          activityEvents: {
            orderBy: { createdAt: 'desc' },
            take: 50,
            include: { actor: { select: { id: true, fullName: true, email: true } } },
          },
        },
      });
      if (!lead) throw new NotFoundError('Lead');
      res.json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/:id/enrich',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = z
        .object({
          websiteUrl: z.string().trim().max(300).optional(),
        })
        .parse(req.body ?? {});
      const brief = await enrichLeadCompany({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        leadId: String(req.params.id),
        actorId: req.auth!.userId,
        websiteUrl: input.websiteUrl,
      });
      res.json({ success: true, data: brief });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.patch(
  '/:id',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = updateLeadSchema.parse(req.body);
      const existing = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: { stage: true },
      });
      if (!existing) throw new NotFoundError('Lead');
      const targetStage =
        input.stageId && input.stageId !== existing.stageId
          ? await findStage(existing.workspaceId, input.stageId)
          : null;
      if (input.ownerId !== existing.ownerId) {
        await assertOwnerIsMember(req.tenant!.organizationId, input.ownerId);
      }

      if (input.contact) {
        if (input.contact.phone === null) {
          const current = await prisma.contact.findUnique({ where: { id: existing.contactId }, select: { email: true } });
          if (!current?.email) throw new ValidationError('Email or phone is required');
        }
        await prisma.contact.update({
          where: { id: existing.contactId },
          data: {
            ...input.contact,
            ...(input.contact.phone !== undefined ? { phoneE164: toE164(input.contact.phone) } : {}),
          },
        });
      }


      const updated = await prisma.lead.update({
        where: { id: existing.id },
        data: {
          source: input.source,
          score: input.score,
          status: targetStage?.name ?? input.status,
          stageId: input.stageId,
          ownerId: input.ownerId,
          dealValueCents: input.dealValueCents,
          expectedCloseDate:
            input.expectedCloseDate === undefined
              ? undefined
              : input.expectedCloseDate
                ? new Date(input.expectedCloseDate)
                : null,
          lostReason: input.lostReason,
          nextFollowUpAt:
            input.nextFollowUpAt === undefined
              ? undefined
              : input.nextFollowUpAt
                ? new Date(input.nextFollowUpAt)
                : null,
          notes: input.notes,
          customFields: input.customFields as Prisma.InputJsonValue | undefined,
        },
        include: {
          contact: true,
          stage: true,
          owner: { select: { id: true, fullName: true, email: true } },
        },
      });

      if (input.stageId && input.stageId !== existing.stageId) {
        await recordActivityEvent({
          organizationId: req.tenant!.organizationId,
          workspaceId: existing.workspaceId,
          actorId: req.auth!.userId,
          leadId: updated.id,
          contactId: updated.contactId,
          eventType: 'PIPELINE_STAGE_CHANGED',
          title: `Stage changed from ${existing.stage?.name ?? existing.status} to ${updated.stage?.name ?? updated.status}`,
        });
      } else if (input.ownerId !== undefined && input.ownerId !== existing.ownerId) {
        await recordActivityEvent({
          organizationId: req.tenant!.organizationId,
          workspaceId: existing.workspaceId,
          actorId: req.auth!.userId,
          leadId: updated.id,
          contactId: updated.contactId,
          eventType: 'TEAM_MEMBER_ASSIGNED',
          title: updated.owner
            ? `Lead assigned to ${updated.owner.fullName}`
            : 'Lead unassigned',
        });
      } else {
        await recordActivityEvent({
          organizationId: req.tenant!.organizationId,
          workspaceId: existing.workspaceId,
          actorId: req.auth!.userId,
          leadId: updated.id,
          contactId: updated.contactId,
          eventType: 'LEAD_UPDATED',
          title: 'Lead profile updated',
        });
      }
      if (updated.ownerId && updated.ownerId !== existing.ownerId) {
        await notifyLeadOwner(req, existing.workspaceId, updated.ownerId, leadAssigned(updated));
      }

      realtimeBus.emit(
        req.tenant!.organizationId,
        'lead.updated',
        { leadId: updated.id, status: updated.status },
        existing.workspaceId
      );
      void leadHappened(updated.id, 'lead.updated');
      if (updated.stageId !== existing.stageId) void leadHappened(updated.id, 'lead.stage_changed');

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  '/:id/notes',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { content } = z.object({ content: z.string().trim().min(1).max(4000) }).parse(req.body);
      const lead = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!lead) throw new NotFoundError('Lead');

      const note = await prisma.internalNote.create({
        data: {
          organizationId: req.tenant!.organizationId,
          workspaceId: lead.workspaceId,
          leadId: lead.id,
          authorId: req.auth!.userId,
          content,
        },
        include: { author: { select: { id: true, fullName: true, email: true } } },
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId: lead.workspaceId,
        actorId: req.auth!.userId,
        leadId: lead.id,
        contactId: lead.contactId,
        eventType: 'NOTE_ADDED',
        title: 'Internal note added',
        description: content.slice(0, 140),
      });

      res.status(201).json({ success: true, data: note });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.delete(
  '/:id',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.lead.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!existing) throw new NotFoundError('Lead');

      await prisma.lead.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
      });

      res.json({ success: true, data: { archived: true } });
    } catch (err) {
      next(err);
    }
  }
);
