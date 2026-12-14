-- Enterprise Platform Control Center: versioned Studio configurations, active pointers, media registry, announcements, and feature rollout targeting.

DO $$ BEGIN
  CREATE TYPE "ExperienceScopeType" AS ENUM ('GLOBAL', 'PLAN', 'ORGANIZATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ExperienceDomain" AS ENUM ('BRAND_TOKENS', 'WEBSITE_NAV', 'WEBSITE_PAGE', 'APP_EXPERIENCE', 'COMPONENT_TEMPLATE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ExperienceVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "FeatureFlag"
  ADD COLUMN IF NOT EXISTS "rolloutPercent" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "allowedPlanCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE IF NOT EXISTS "ExperienceConfigVersion" (
  "id" UUID NOT NULL,
  "scopeType" "ExperienceScopeType" NOT NULL DEFAULT 'GLOBAL',
  "organizationId" UUID,
  "planId" UUID,
  "domain" "ExperienceDomain" NOT NULL,
  "slugOrKey" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "ExperienceVersionStatus" NOT NULL DEFAULT 'DRAFT',
  "schemaVersion" INTEGER NOT NULL DEFAULT 1,
  "configJson" JSONB NOT NULL,
  "checksum" TEXT NOT NULL,
  "releaseNotes" TEXT,
  "createdById" UUID NOT NULL,
  "publishedById" UUID,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExperienceConfigVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExperienceConfigVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExperienceConfigVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExperienceConfigVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ExperienceConfigVersion_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExperienceConfigVersion_scopeType_organizationId_planId_domain_slugOrKey_version_key"
  ON "ExperienceConfigVersion"("scopeType", "organizationId", "planId", "domain", "slugOrKey", "version");
CREATE INDEX IF NOT EXISTS "ExperienceConfigVersion_domain_slugOrKey_status_idx"
  ON "ExperienceConfigVersion"("domain", "slugOrKey", "status");
CREATE INDEX IF NOT EXISTS "ExperienceConfigVersion_organizationId_status_idx"
  ON "ExperienceConfigVersion"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "ExperienceActivePointer" (
  "id" UUID NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "scopeType" "ExperienceScopeType" NOT NULL,
  "organizationId" UUID,
  "planId" UUID,
  "domain" "ExperienceDomain" NOT NULL,
  "slugOrKey" TEXT NOT NULL,
  "activeVersionId" UUID NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExperienceActivePointer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExperienceActivePointer_activeVersionId_fkey" FOREIGN KEY ("activeVersionId") REFERENCES "ExperienceConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ExperienceActivePointer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExperienceActivePointer_scopeKey_key" ON "ExperienceActivePointer"("scopeKey");
CREATE UNIQUE INDEX IF NOT EXISTS "ExperienceActivePointer_activeVersionId_key" ON "ExperienceActivePointer"("activeVersionId");
CREATE INDEX IF NOT EXISTS "ExperienceActivePointer_organizationId_domain_idx" ON "ExperienceActivePointer"("organizationId", "domain");

CREATE TABLE IF NOT EXISTS "ExperienceMediaAsset" (
  "id" UUID NOT NULL,
  "storageKey" TEXT NOT NULL,
  "publicUrl" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "altText" TEXT NOT NULL DEFAULT '',
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExperienceMediaAsset_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExperienceMediaAsset_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExperienceMediaAsset_storageKey_key" ON "ExperienceMediaAsset"("storageKey");

CREATE TABLE IF NOT EXISTS "PlatformAnnouncement" (
  "id" UUID NOT NULL,
  "scopeType" "ExperienceScopeType" NOT NULL DEFAULT 'GLOBAL',
  "organizationId" UUID,
  "planCode" TEXT,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "variant" TEXT NOT NULL DEFAULT 'info',
  "ctaLabel" TEXT,
  "ctaPath" TEXT,
  "dismissible" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAnnouncement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformAnnouncement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlatformAnnouncement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PlatformAnnouncement_scopeType_isActive_idx" ON "PlatformAnnouncement"("scopeType", "isActive");
CREATE INDEX IF NOT EXISTS "PlatformAnnouncement_organizationId_isActive_idx" ON "PlatformAnnouncement"("organizationId", "isActive");
