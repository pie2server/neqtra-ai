import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { ConflictError, NotFoundError, ValidationError } from '@neqtra/shared';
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
import { realtimeBus } from '../../lib/realtime.js';

export const contactsRouter = Router();

contactsRouter.use(requireAuth, requireTenantContext);

const contactSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().max(100).optional().nullable(),
  email: z.string().trim().email().toLowerCase().optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  company: z.string().trim().max(150).optional().nullable(),
  website: z.string().trim().max(255).optional().nullable(),
  jobTitle: z.string().trim().max(120).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  country: z.string().trim().max(80).optional().nullable(),
  industry: z.string().trim().max(100).optional().nullable(),
  linkedinUrl: z.string().trim().url().optional().nullable().or(z.literal('')),
  source: z.string().trim().max(80).optional().nullable(),
  tags: z.array(z.string().trim().min(1)).optional(),
  notes: z.string().max(4000).optional().nullable(),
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

contactsRouter.get(
  '/',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const source = typeof req.query.source === 'string' ? req.query.source.trim() : '';
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

      const where = {
        organizationId: req.tenant!.organizationId,
        workspaceId,
        deletedAt: null,
        // Synced spam creates senders; keep them out of the CRM unless they become leads
        NOT: {
          leads: { none: {} },
          conversations: { some: {}, every: { folder: 'SPAM' as const } },
        },
        ...(source ? { source } : {}),
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: 'insensitive' as const } },
                { lastName: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
                { company: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };

      const [contacts, total] = await Promise.all([
        prisma.contact.findMany({
          where,
          include: {
            _count: { select: { leads: true, conversations: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.contact.count({ where }),
      ]);

      res.json({
        success: true,
        data: contacts,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.post(
  '/',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const input = contactSchema.parse(req.body);
      const phoneE164 = toE164(input.phone);
      if (!input.email && !input.phone) {
        throw new ValidationError('Email or phone is required');
      }

      if (input.email) {
        const duplicate = await prisma.contact.findFirst({
          where: { workspaceId, email: input.email, deletedAt: null },
        });
        if (duplicate) {
          throw new ConflictError(`A contact with email ${input.email} already exists in this workspace`);
        }
      }

      const contact = await createContact({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        ...input,
        email: input.email ?? null,
        phoneE164,
        linkedinUrl: input.linkedinUrl || null,
        tags: input.tags ?? [],
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId,
        actorId: req.auth!.userId,
        contactId: contact.id,
        eventType: 'CONTACT_CREATED',
        title: `Contact created: ${contact.firstName} ${contact.lastName ?? ''}`.trim(),
        description: contact.email ?? contact.phone ?? undefined,
      });

      res.status(201).json({ success: true, data: contact });
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.get(
  '/export',
  requirePermission('leads:export'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const header = 'firstName,lastName,email,phone,company,jobTitle,location,country,source,tags';
      const escapeCsv = sanitizeCsvCell;
      await sendCsv(
        res,
        'neqtra-contacts.csv',
        header,
        (page) =>
          prisma.contact.findMany({
            where: { organizationId: req.tenant!.organizationId, workspaceId, deletedAt: null },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...page,
          }),
        (c) => [
          escapeCsv(c.firstName),
          escapeCsv(c.lastName),
          escapeCsv(c.email),
          escapeCsv(c.phone),
          escapeCsv(c.company),
          escapeCsv(c.jobTitle),
          escapeCsv(c.location),
          escapeCsv(c.country),
          escapeCsv(c.source),
          escapeCsv(c.tags.join(';')),
        ]
      );
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.post(
  '/import',
  requirePermission('leads:import'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const workspaceId = await resolveWorkspaceId(req);
      const body = z.object({ csv: z.string().min(1) }).parse(req.body);
      const lines = parseCsv(body.csv);
      if (lines.length < 2) {
        throw new ValidationError('CSV must include a header row and at least one data row');
      }

      const headers = lines[0].map((h) => h.toLowerCase());
      const emailIdx = headers.indexOf('email');
      const firstNameIdx = headers.findIndex((h) => h === 'firstname' || h === 'first_name' || h === 'name');
      if (emailIdx === -1) {
        throw new ValidationError('CSV header must include an "email" column');
      }

      let imported = 0;
      let duplicatesSkipped = 0;
      const errors: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i];
        const email = cols[emailIdx]?.toLowerCase();
        if (!email || !email.includes('@')) {
          errors.push(`Row ${i + 1}: invalid email`);
          continue;
        }
        const existing = await prisma.contact.findFirst({
          where: { workspaceId, email, deletedAt: null },
        });
        if (existing) {
          duplicatesSkipped++;
          continue;
        }

        const getCol = (name: string) => {
          const idx = headers.indexOf(name);
          return idx >= 0 ? cols[idx] || null : null;
        };

        await createContact({
          organizationId: req.tenant!.organizationId,
          workspaceId,
          firstName: (firstNameIdx >= 0 && cols[firstNameIdx]) || email.split('@')[0],
          lastName: getCol('lastname') ?? getCol('last_name'),
          email,
          phone: getCol('phone'),
          phoneE164: toE164(getCol('phone')),
          company: getCol('company'),
          jobTitle: getCol('jobtitle') ?? getCol('job_title'),
          location: getCol('location'),
          country: getCol('country'),
          source: getCol('source') ?? 'csv_import',
        });
        imported++;
      }

      res.status(201).json({
        success: true,
        data: { imported, duplicatesSkipped, errors },
      });
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.get(
  '/:id',
  requirePermission('leads:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const contact = await prisma.contact.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
        include: {
          leads: {
            where: { deletedAt: null },
            include: {
              stage: true,
              owner: { select: { id: true, fullName: true, email: true } },
            },
          },
          conversations: {
            orderBy: { lastMessageAt: 'desc' },
            take: 20,
          },
          activityEvents: {
            orderBy: { createdAt: 'desc' },
            take: 30,
            include: { actor: { select: { id: true, fullName: true, email: true } } },
          },
        },
      });
      if (!contact) throw new NotFoundError('Contact');
      res.json({ success: true, data: contact });
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.patch(
  '/:id',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = contactSchema.partial().parse(req.body);
      const existing = await prisma.contact.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!existing) throw new NotFoundError('Contact');
      const nextEmail = input.email !== undefined ? input.email : existing.email;
      const nextPhone = input.phone !== undefined ? input.phone : existing.phone;
      if (!nextEmail && !nextPhone) throw new ValidationError('Email or phone is required');
      if (input.email && input.email !== existing.email) {
        const taken = await prisma.contact.findFirst({
          where: { workspaceId: existing.workspaceId, email: input.email, id: { not: existing.id } },
          select: { deletedAt: true },
        });
        if (taken) {
          throw new ConflictError(
            taken.deletedAt
              ? `A deleted contact still has the email ${input.email}. Add that contact again instead.`
              : `A contact with email ${input.email} already exists in this workspace`
          );
        }
      }

      const updated = await prisma.contact.update({
        where: { id: existing.id },
        data: {
          ...input,
          ...(input.phone !== undefined ? { phoneE164: toE164(input.phone) } : {}),
          ...(input.linkedinUrl !== undefined ? { linkedinUrl: input.linkedinUrl || null } : {}),
        },
      });

      await recordActivityEvent({
        organizationId: req.tenant!.organizationId,
        workspaceId: existing.workspaceId,
        actorId: req.auth!.userId,
        contactId: updated.id,
        eventType: 'CONTACT_UPDATED',
        title: `Contact updated: ${updated.firstName} ${updated.lastName ?? ''}`.trim(),
      });

      realtimeBus.emit(
        req.tenant!.organizationId,
        'contact.updated',
        { contactId: updated.id },
        existing.workspaceId
      );

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

contactsRouter.delete(
  '/:id',
  requirePermission('leads:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await prisma.contact.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
          ...(req.tenant!.workspaceId ? { workspaceId: req.tenant!.workspaceId } : {}),
          deletedAt: null,
        },
      });
      if (!existing) throw new NotFoundError('Contact');

      await prisma.contact.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
      });

      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);
