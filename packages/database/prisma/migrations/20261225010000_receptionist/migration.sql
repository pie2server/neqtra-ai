
-- CreateTable
CREATE TABLE "Receptionist" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "phoneNumberId" UUID,
    "name" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "greeting" TEXT NOT NULL,
    "businessInfo" TEXT NOT NULL,
    "instructions" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT 'English',
    "useKnowledge" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "dograhWorkflowId" INTEGER,
    "dograhCredentialUuid" TEXT,
    "dograhToolUuid" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "lineNumber" TEXT,
    "lineConfigId" INTEGER,
    "lineId" INTEGER,
    "lineError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Receptionist_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Receptionist_lineNumber_key" ON "Receptionist"("lineNumber");

-- CreateIndex
CREATE INDEX "Receptionist_organizationId_workspaceId_idx" ON "Receptionist"("organizationId", "workspaceId");

-- AddForeignKey
ALTER TABLE "Receptionist" ADD CONSTRAINT "Receptionist_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receptionist" ADD CONSTRAINT "Receptionist_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "ExperienceConfigVersion_scopeType_organizationId_planId_domain_" RENAME TO "ExperienceConfigVersion_scopeType_organizationId_planId_dom_key";


-- Devices that hear about new emails also hear about answered calls; each person can turn it off.
UPDATE "PushDevice" SET "types" = array_append("types", 'CALL')
WHERE 'EMAIL' = ANY("types") AND NOT 'CALL' = ANY("types");
