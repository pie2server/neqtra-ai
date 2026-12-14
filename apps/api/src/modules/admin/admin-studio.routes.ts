import { Router } from 'express';
import { z } from 'zod';
import {
  prisma,
  type ExperienceDomain,
  type ExperienceScopeType,
  type Prisma,
} from '@neqtra/database';
import {
  AppError,
  NotFoundError,
  ValidationError,
  canonicalJsonChecksum,
  validateExperiencePayload,
} from '@neqtra/shared';
import { isSafeNavTarget } from '@neqtra/types';
import { requireAdminPermission, type AuthenticatedRequest } from '../../middleware/auth.js';
import { assertSafeExternalUrl } from '../../lib/ssrf.js';
import {
  buildExperienceScopeKey,
  invalidateExperienceCache,
  resolveEffectiveAppExperience,
} from '../studio/experience-resolver.js';

export const adminStudioRouter = Router();

const scopeTypeEnum = z.enum(['GLOBAL', 'PLAN', 'ORGANIZATION']);
const domainEnum = z.enum([
  'BRAND_TOKENS',
  'WEBSITE_NAV',
  'WEBSITE_PAGE',
  'APP_EXPERIENCE',
  'COMPONENT_TEMPLATE',
]);

/**
 * Serialises every version-changing operation (draft numbering, publish, rollback) for one
 * configuration scope. Transaction-scoped advisory lock: released on commit or rollback.
 */
async function lockExperienceScope(tx: Prisma.TransactionClient, scopeKey: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scopeKey}, 0))`;
}

function assertScopeAllowedForDomain(scopeType: ExperienceScopeType, domain: ExperienceDomain): void {
  if (
    scopeType !== 'GLOBAL' &&
    (domain === 'WEBSITE_NAV' || domain === 'WEBSITE_PAGE' || domain === 'COMPONENT_TEMPLATE')
  ) {
    throw new ValidationError(
      `Domain ${domain} only supports GLOBAL scope (tenant overrides apply to APP_EXPERIENCE and BRAND_TOKENS only)`
    );
  }
}

adminStudioRouter.get(
  '/studio/configs',
  requireAdminPermission('admin:studio:read'),
  async (req, res, next) => {
    try {
      const scopeType =
        typeof req.query.scopeType === 'string' && req.query.scopeType !== 'ALL'
          ? (req.query.scopeType as ExperienceScopeType)
          : undefined;
      const domain =
        typeof req.query.domain === 'string' && req.query.domain !== 'ALL'
          ? (req.query.domain as ExperienceDomain)
          : undefined;
      const organizationId =
        typeof req.query.organizationId === 'string' && req.query.organizationId
          ? req.query.organizationId
          : undefined;
      const slugOrKey =
        typeof req.query.slugOrKey === 'string' && req.query.slugOrKey
          ? req.query.slugOrKey
          : undefined;

      const [versions, pointers] = await Promise.all([
        prisma.experienceConfigVersion.findMany({
          where: {
            ...(scopeType ? { scopeType } : {}),
            ...(domain ? { domain } : {}),
            ...(organizationId ? { organizationId } : {}),
            ...(slugOrKey ? { slugOrKey } : {}),
          },
          include: {
            organization: { select: { id: true, name: true, slug: true } },
            plan: { select: { id: true, code: true, name: true } },
            createdBy: { select: { id: true, email: true, fullName: true } },
            publishedBy: { select: { id: true, email: true, fullName: true } },
          },
          orderBy: [{ createdAt: 'desc' }],
          take: 100,
        }),
        prisma.experienceActivePointer.findMany({
          include: {
            activeVersion: {
              select: { id: true, version: true, checksum: true, publishedAt: true, releaseNotes: true },
            },
          },
        }),
      ]);

      res.json({ success: true, data: { versions, pointers } });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.get(
  '/studio/configs/:id',
  requireAdminPermission('admin:studio:read'),
  async (req, res, next) => {
    try {
      const version = await prisma.experienceConfigVersion.findUnique({
        where: { id: String(req.params.id) },
        include: {
          organization: { select: { id: true, name: true, slug: true } },
          plan: { select: { id: true, code: true, name: true } },
          createdBy: { select: { id: true, email: true, fullName: true } },
          publishedBy: { select: { id: true, email: true, fullName: true } },
        },
      });
      if (!version) throw new NotFoundError('ExperienceConfigVersion');

      const scopeKey = buildExperienceScopeKey(
        version.scopeType,
        version.domain,
        version.slugOrKey,
        version.organizationId,
        version.planId
      );
      const pointer = await prisma.experienceActivePointer.findUnique({
        where: { scopeKey },
        include: { activeVersion: true },
      });

      res.json({
        success: true,
        data: {
          version,
          activePublished: pointer?.activeVersion ?? null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/configs/draft',
  requireAdminPermission('admin:studio:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          scopeType: scopeTypeEnum.default('GLOBAL'),
          organizationId: z.string().uuid().nullable().optional(),
          planId: z.string().uuid().nullable().optional(),
          domain: domainEnum,
          slugOrKey: z.string().trim().min(1).max(80).default('default'),
          configJson: z.unknown(),
          releaseNotes: z.string().trim().max(400).optional(),
        })
        .parse(req.body);

      assertScopeAllowedForDomain(input.scopeType, input.domain);
      if (input.scopeType === 'ORGANIZATION' && !input.organizationId) {
        throw new ValidationError('organizationId is required when scopeType is ORGANIZATION');
      }
      if (input.scopeType === 'PLAN' && !input.planId) {
        throw new ValidationError('planId is required when scopeType is PLAN');
      }

      if (input.organizationId) {
        const org = await prisma.organization.findFirst({
          where: { id: input.organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!org) throw new NotFoundError('Organization');
      }
      if (input.planId) {
        const plan = await prisma.plan.findUnique({ where: { id: input.planId }, select: { id: true } });
        if (!plan) throw new NotFoundError('Plan');
      }

      const { parsed, warnings } = validateExperiencePayload(input.domain, input.configJson);
      const checksum = canonicalJsonChecksum(parsed);

      const draftScopeKey = buildExperienceScopeKey(
        input.scopeType,
        input.domain,
        input.slugOrKey,
        input.scopeType === 'ORGANIZATION' ? input.organizationId : null,
        input.scopeType === 'PLAN' ? input.planId : null
      );
      const created = await prisma.$transaction(async (tx) => {
        await lockExperienceScope(tx, draftScopeKey);
        const latest = await tx.experienceConfigVersion.findFirst({
          where: {
            scopeType: input.scopeType,
            organizationId: input.scopeType === 'ORGANIZATION' ? input.organizationId! : null,
            planId: input.scopeType === 'PLAN' ? input.planId! : null,
            domain: input.domain,
            slugOrKey: input.slugOrKey,
          },
          orderBy: { version: 'desc' },
          select: { version: true },
        });

        return tx.experienceConfigVersion.create({
        data: {
          scopeType: input.scopeType,
          organizationId: input.scopeType === 'ORGANIZATION' ? input.organizationId! : null,
          planId: input.scopeType === 'PLAN' ? input.planId! : null,
          domain: input.domain,
          slugOrKey: input.slugOrKey,
          version: (latest?.version ?? 0) + 1,
          status: 'DRAFT',
          configJson: parsed as Prisma.InputJsonValue,
          checksum,
          releaseNotes: input.releaseNotes ?? null,
          createdById: req.auth!.userId,
        },
        });
      });

      await prisma.auditLog.create({
        data: {
          organizationId: created.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_EXPERIENCE_DRAFT_SAVED',
          resource: 'ExperienceConfigVersion',
          resourceId: created.id,
          details: {
            scopeType: created.scopeType,
            domain: created.domain,
            slugOrKey: created.slugOrKey,
            version: created.version,
          },
        },
      });

      res.status(201).json({ success: true, data: { version: created, warnings } });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/configs/:id/validate',
  requireAdminPermission('admin:studio:read'),
  async (req, res, next) => {
    try {
      const existing = await prisma.experienceConfigVersion.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!existing) throw new NotFoundError('ExperienceConfigVersion');

      const errors: string[] = [];
      let warnings: string[] = [];
      try {
        assertScopeAllowedForDomain(existing.scopeType, existing.domain);
        const resVal = validateExperiencePayload(existing.domain, existing.configJson);
        warnings = resVal.warnings;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Schema validation failed');
      }

      res.json({
        success: true,
        data: {
          valid: errors.length === 0,
          errors,
          warnings,
          checksum: existing.checksum,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/configs/:id/publish',
  requireAdminPermission('admin:studio:publish'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({ releaseNotes: z.string().trim().max(400).optional() })
        .parse(req.body ?? {});
      const targetId = String(req.params.id);

      const existing = await prisma.experienceConfigVersion.findUnique({ where: { id: targetId } });
      if (!existing) throw new NotFoundError('ExperienceConfigVersion');

      assertScopeAllowedForDomain(existing.scopeType, existing.domain);
      const { warnings } = validateExperiencePayload(existing.domain, existing.configJson);

      const scopeKey = buildExperienceScopeKey(
        existing.scopeType,
        existing.domain,
        existing.slugOrKey,
        existing.organizationId,
        existing.planId
      );

      const published = await prisma.$transaction(async (tx) => {
        await lockExperienceScope(tx, scopeKey);
        // Re-read under the lock. Only drafts are published: published and archived versions
        // are immutable history (restore one with rollback, which creates a new version).
        const current = await tx.experienceConfigVersion.findUnique({
          where: { id: existing.id },
          select: { status: true },
        });
        if (current?.status !== 'DRAFT') {
          throw new AppError(
            409,
            'EXPERIENCE_VERSION_NOT_DRAFT',
            'Only drafts can be published. Use rollback to restore an earlier version.'
          );
        }
        await tx.experienceConfigVersion.updateMany({
          where: {
            scopeType: existing.scopeType,
            organizationId: existing.organizationId,
            planId: existing.planId,
            domain: existing.domain,
            slugOrKey: existing.slugOrKey,
            status: 'PUBLISHED',
            id: { not: existing.id },
          },
          data: { status: 'ARCHIVED' },
        });

        const updated = await tx.experienceConfigVersion.update({
          where: { id: existing.id },
          data: {
            status: 'PUBLISHED',
            publishedById: req.auth!.userId,
            publishedAt: new Date(),
            ...(body.releaseNotes ? { releaseNotes: body.releaseNotes } : {}),
          },
        });

        await tx.experienceActivePointer.upsert({
          where: { scopeKey },
          update: { activeVersionId: updated.id },
          create: {
            scopeKey,
            scopeType: existing.scopeType,
            organizationId: existing.organizationId,
            planId: existing.planId,
            domain: existing.domain,
            slugOrKey: existing.slugOrKey,
            activeVersionId: updated.id,
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId: existing.organizationId,
            userId: req.auth!.userId,
            action: 'ADMIN_EXPERIENCE_PUBLISHED',
            resource: 'ExperienceConfigVersion',
            resourceId: updated.id,
            details: {
              scopeKey,
              version: updated.version,
              releaseNotes: updated.releaseNotes,
            },
          },
        });

        return updated;
      });

      await invalidateExperienceCache();
      res.json({ success: true, data: { published, warnings } });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/configs/:id/rollback',
  requireAdminPermission('admin:studio:publish'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { reason } = z.object({ reason: z.string().trim().min(3).max(400) }).parse(req.body);
      const sourceId = String(req.params.id);

      const source = await prisma.experienceConfigVersion.findUnique({ where: { id: sourceId } });
      if (!source) throw new NotFoundError('ExperienceConfigVersion');
      if (source.status === 'DRAFT') {
        throw new AppError(
          409,
          'EXPERIENCE_ROLLBACK_SOURCE_DRAFT',
          'Rollback restores a previously published version. Publish a draft instead.'
        );
      }

      assertScopeAllowedForDomain(source.scopeType, source.domain);
      validateExperiencePayload(source.domain, source.configJson);

      const scopeKey = buildExperienceScopeKey(
        source.scopeType,
        source.domain,
        source.slugOrKey,
        source.organizationId,
        source.planId
      );

      const rolledBack = await prisma.$transaction(async (tx) => {
        await lockExperienceScope(tx, scopeKey);
        const latest = await tx.experienceConfigVersion.findFirst({
          where: {
            scopeType: source.scopeType,
            organizationId: source.organizationId,
            planId: source.planId,
            domain: source.domain,
            slugOrKey: source.slugOrKey,
          },
          orderBy: { version: 'desc' },
          select: { version: true },
        });

        await tx.experienceConfigVersion.updateMany({
          where: {
            scopeType: source.scopeType,
            organizationId: source.organizationId,
            planId: source.planId,
            domain: source.domain,
            slugOrKey: source.slugOrKey,
            status: 'PUBLISHED',
          },
          data: { status: 'ARCHIVED' },
        });

        const nextPublished = await tx.experienceConfigVersion.create({
          data: {
            scopeType: source.scopeType,
            organizationId: source.organizationId,
            planId: source.planId,
            domain: source.domain,
            slugOrKey: source.slugOrKey,
            version: (latest?.version ?? source.version) + 1,
            status: 'PUBLISHED',
            schemaVersion: source.schemaVersion,
            configJson: source.configJson as Prisma.InputJsonValue,
            checksum: source.checksum,
            releaseNotes: `Rollback to v${source.version}: ${reason}`,
            createdById: req.auth!.userId,
            publishedById: req.auth!.userId,
            publishedAt: new Date(),
          },
        });

        await tx.experienceActivePointer.upsert({
          where: { scopeKey },
          update: { activeVersionId: nextPublished.id },
          create: {
            scopeKey,
            scopeType: source.scopeType,
            organizationId: source.organizationId,
            planId: source.planId,
            domain: source.domain,
            slugOrKey: source.slugOrKey,
            activeVersionId: nextPublished.id,
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId: source.organizationId,
            userId: req.auth!.userId,
            action: 'ADMIN_EXPERIENCE_ROLLED_BACK',
            resource: 'ExperienceConfigVersion',
            resourceId: nextPublished.id,
            details: {
              scopeKey,
              restoredFromVersionId: source.id,
              restoredFromVersion: source.version,
              newVersion: nextPublished.version,
              reason,
            },
          },
        });

        return nextPublished;
      });

      await invalidateExperienceCache();
      res.json({ success: true, data: rolledBack });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.get(
  '/studio/effective/:organizationId',
  requireAdminPermission('admin:studio:read'),
  async (req, res, next) => {
    try {
      const organizationId = String(req.params.organizationId);
      const previewVersionId =
        typeof req.query.previewVersionId === 'string' ? req.query.previewVersionId : undefined;

      const org = await prisma.organization.findFirst({
        where: { id: organizationId, deletedAt: null },
        include: { subscription: { include: { plan: true } } },
      });
      if (!org) throw new NotFoundError('Organization');

      const effective = await resolveEffectiveAppExperience({
        organizationId: org.id,
        planId: org.subscription?.planId ?? null,
        planCode: org.subscription?.plan.code ?? null,
        planFeatures: (org.subscription?.plan.features as Record<string, boolean>) ?? {},
        previewVersionId,
      });

      res.json({
        success: true,
        data: {
          organization: { id: org.id, name: org.name, slug: org.slug },
          effective,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.get(
  '/studio/media',
  requireAdminPermission('admin:studio:read'),
  async (_req, res, next) => {
    try {
      const assets = await prisma.experienceMediaAsset.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { createdBy: { select: { email: true, fullName: true } } },
      });
      const storageConfigured = Boolean(process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID);
      res.json({ success: true, data: { assets, storageConfigured } });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/media',
  requireAdminPermission('admin:media:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          publicUrl: z.string().trim().min(1).max(500),
          filename: z.string().trim().min(1).max(160),
          mimeType: z.string().trim().min(3).max(80).default('image/png'),
          sizeBytes: z.coerce.number().int().min(0).max(20_000_000).default(0),
          altText: z.string().trim().max(240).default(''),
          mode: z.enum(['url', 's3_upload']).default('url'),
        })
        .parse(req.body);

      if (input.mode === 's3_upload' && !(process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID)) {
        throw new AppError(
          503,
          'STORAGE_UNCONFIGURED',
          'S3-compatible object storage credentials (S3_BUCKET, S3_ACCESS_KEY_ID) are not configured. Register a verified HTTPS asset URL instead.'
        );
      }

      // Relative paths must stay on our origin (no `//host` or `/\\host`); absolute URLs
      // must pass the outbound URL policy.
      if (!isSafeNavTarget(input.publicUrl)) {
        throw new ValidationError('publicUrl must be a same-origin path or an http(s) URL');
      }
      if (!input.publicUrl.startsWith('/')) {
        await assertSafeExternalUrl(input.publicUrl);
      }

      const storageKey = `studio/${Date.now()}-${input.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const asset = await prisma.experienceMediaAsset.create({
        data: {
          storageKey,
          publicUrl: input.publicUrl,
          filename: input.filename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          altText: input.altText,
          createdById: req.auth!.userId,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_MEDIA_ASSET_CREATED',
          resource: 'ExperienceMediaAsset',
          resourceId: asset.id,
          details: { filename: asset.filename, publicUrl: asset.publicUrl },
        },
      });

      res.status(201).json({ success: true, data: asset });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.delete(
  '/studio/media/:id',
  requireAdminPermission('admin:media:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.experienceMediaAsset.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('ExperienceMediaAsset');
      const deleted = await prisma.experienceMediaAsset.delete({ where: { id } });
      await prisma.auditLog.create({
        data: {
          userId: req.auth!.userId,
          action: 'ADMIN_MEDIA_ASSET_DELETED',
          resource: 'ExperienceMediaAsset',
          resourceId: id,
          details: { filename: deleted.filename },
        },
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.get(
  '/studio/announcements',
  requireAdminPermission('admin:studio:read'),
  async (_req, res, next) => {
    try {
      const announcements = await prisma.platformAnnouncement.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          organization: { select: { id: true, name: true } },
          createdBy: { select: { email: true, fullName: true } },
        },
        take: 100,
      });
      res.json({ success: true, data: announcements });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.post(
  '/studio/announcements',
  requireAdminPermission('admin:studio:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          scopeType: scopeTypeEnum.default('GLOBAL'),
          organizationId: z.string().uuid().nullable().optional(),
          planCode: z.string().trim().max(40).nullable().optional(),
          title: z.string().trim().min(2).max(120),
          message: z.string().trim().min(2).max(400),
          variant: z.enum(['info', 'warning', 'maintenance']).default('info'),
          ctaLabel: z.string().trim().max(40).nullable().optional(),
          ctaPath: z
            .string()
            .trim()
            .max(300)
            .refine((v) => !v || isSafeNavTarget(v), 'Invalid CTA target')
            .nullable()
            .optional(),
          dismissible: z.boolean().default(true),
          isActive: z.boolean().default(true),
          startsAt: z.string().datetime().nullable().optional(),
          endsAt: z.string().datetime().nullable().optional(),
        })
        .parse(req.body);

      // A scoped announcement with no valid target would be saved but never shown to anyone.
      if (input.scopeType === 'ORGANIZATION') {
        if (!input.organizationId) {
          throw new ValidationError('organizationId is required when scopeType is ORGANIZATION');
        }
        const org = await prisma.organization.findFirst({
          where: { id: input.organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!org) throw new NotFoundError('Organization');
      }
      if (input.scopeType === 'PLAN') {
        if (!input.planCode) throw new ValidationError('planCode is required when scopeType is PLAN');
        const plan = await prisma.plan.findUnique({ where: { code: input.planCode }, select: { id: true } });
        if (!plan) throw new NotFoundError('Plan');
      }

      const created = await prisma.platformAnnouncement.create({
        data: {
          scopeType: input.scopeType,
          organizationId: input.scopeType === 'ORGANIZATION' ? input.organizationId ?? null : null,
          planCode: input.scopeType === 'PLAN' ? input.planCode ?? null : null,
          title: input.title,
          message: input.message,
          variant: input.variant,
          ctaLabel: input.ctaLabel ?? null,
          ctaPath: input.ctaPath ?? null,
          dismissible: input.dismissible,
          isActive: input.isActive,
          startsAt: input.startsAt ? new Date(input.startsAt) : null,
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          createdById: req.auth!.userId,
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: created.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_ANNOUNCEMENT_CREATED',
          resource: 'PlatformAnnouncement',
          resourceId: created.id,
          details: { title: created.title, scopeType: created.scopeType, variant: created.variant },
        },
      });

      await invalidateExperienceCache();
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.patch(
  '/studio/announcements/:id',
  requireAdminPermission('admin:studio:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const input = z
        .object({
          title: z.string().trim().min(2).max(120).optional(),
          message: z.string().trim().min(2).max(400).optional(),
          variant: z.enum(['info', 'warning', 'maintenance']).optional(),
          isActive: z.boolean().optional(),
        })
        .parse(req.body);

      const existing = await prisma.platformAnnouncement.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('PlatformAnnouncement');

      const updated = await prisma.platformAnnouncement.update({ where: { id }, data: input });
      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_ANNOUNCEMENT_UPDATED',
          resource: 'PlatformAnnouncement',
          resourceId: id,
          details: { title: updated.title, isActive: updated.isActive },
        },
      });
      await invalidateExperienceCache();
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminStudioRouter.delete(
  '/studio/announcements/:id',
  requireAdminPermission('admin:studio:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.platformAnnouncement.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('PlatformAnnouncement');
      await prisma.platformAnnouncement.delete({ where: { id } });
      await prisma.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          userId: req.auth!.userId,
          action: 'ADMIN_ANNOUNCEMENT_DELETED',
          resource: 'PlatformAnnouncement',
          resourceId: id,
          details: { title: existing.title, scopeType: existing.scopeType },
        },
      });
      await invalidateExperienceCache();
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);
