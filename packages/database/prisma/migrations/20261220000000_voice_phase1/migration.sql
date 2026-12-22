-- CreateEnum
CREATE TYPE "VoiceCallDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "VoiceCallStatus" AS ENUM ('QUEUED', 'RINGING', 'IN_PROGRESS', 'TRANSFERRING', 'TRANSFERRED', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'CANCELED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "PhoneNumberSeries" AS ENUM ('STANDARD_10_DIGIT', 'SERIES_140', 'SERIES_1600', 'TOLL_FREE');

-- CreateEnum
CREATE TYPE "CallConsentKind" AS ENUM ('CONSENT_PROMOTIONAL', 'CONSENT_SERVICE', 'CONSENT_RECORDING', 'DO_NOT_CALL');

-- CreateEnum
CREATE TYPE "CallingCampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELED');

-- AlterTable
ALTER TABLE "OrganizationMember" ADD COLUMN     "voiceCampaignApprover" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "phoneE164" TEXT,
ALTER COLUMN "email" DROP NOT NULL;

-- CreateTable
CREATE TABLE "VoiceOrgSettings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "recordingRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "outboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "defaultCallWindow" JSONB,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceOrgSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAgentProfile" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "voiceProvider" TEXT NOT NULL,
    "voiceId" TEXT NOT NULL,
    "sttProvider" TEXT NOT NULL,
    "sttLanguage" TEXT NOT NULL DEFAULT 'en-IN',
    "greeting" TEXT,
    "disclosureText" TEXT NOT NULL,
    "inboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "outboundAllowed" BOOLEAN NOT NULL DEFAULT false,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "maxCallSeconds" INTEGER NOT NULL DEFAULT 600,
    "transferTargets" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceAgentProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoicePhoneNumber" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "integrationId" UUID,
    "provider" TEXT NOT NULL,
    "providerNumberId" TEXT,
    "e164" TEXT NOT NULL,
    "series" "PhoneNumberSeries" NOT NULL DEFAULT 'STANDARD_10_DIGIT',
    "inboundAgentId" UUID,
    "outboundEnabled" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoicePhoneNumber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceCall" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID,
    "phoneNumberId" UUID,
    "conversationId" UUID,
    "contactId" UUID,
    "leadId" UUID,
    "campaignId" UUID,
    "initiatedById" UUID,
    "direction" "VoiceCallDirection" NOT NULL,
    "status" "VoiceCallStatus" NOT NULL DEFAULT 'QUEUED',
    "fromE164" TEXT NOT NULL,
    "toE164" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerCallId" TEXT,
    "livekitRoom" TEXT,
    "startedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "endReason" TEXT,
    "transferredTo" TEXT,
    "recordingRef" TEXT,
    "recordingConsentAt" TIMESTAMP(3),
    "recordingDeletedAt" TIMESTAMP(3),
    "summary" TEXT,
    "outcome" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceCallEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceCallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "e164" TEXT NOT NULL,
    "contactId" UUID,
    "kind" "CallConsentKind" NOT NULL,
    "source" TEXT NOT NULL,
    "evidence" JSONB,
    "recordedById" UUID,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallingCampaign" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "phoneNumberId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" "CallingCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "callWindow" JSONB NOT NULL,
    "maxConcurrent" INTEGER NOT NULL DEFAULT 1,
    "maxPerHour" INTEGER NOT NULL DEFAULT 30,
    "maxAttempts" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallingCampaignRecipient" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "leadId" UUID,
    "contactId" UUID,
    "e164" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "blockReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastCallId" UUID,
    "nextAttemptAt" TIMESTAMP(3),

    CONSTRAINT "CallingCampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VoiceOrgSettings_organizationId_key" ON "VoiceOrgSettings"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceAgentProfile_agentId_key" ON "VoiceAgentProfile"("agentId");

-- CreateIndex
CREATE INDEX "VoiceAgentProfile_organizationId_workspaceId_idx" ON "VoiceAgentProfile"("organizationId", "workspaceId");

-- CreateIndex
CREATE INDEX "VoicePhoneNumber_organizationId_workspaceId_idx" ON "VoicePhoneNumber"("organizationId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "VoicePhoneNumber_provider_e164_key" ON "VoicePhoneNumber"("provider", "e164");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_conversationId_key" ON "VoiceCall"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_idempotencyKey_key" ON "VoiceCall"("idempotencyKey");

-- CreateIndex
CREATE INDEX "VoiceCall_organizationId_workspaceId_createdAt_idx" ON "VoiceCall"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "VoiceCall_workspaceId_status_idx" ON "VoiceCall"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "VoiceCall_campaignId_idx" ON "VoiceCall"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCall_provider_providerCallId_key" ON "VoiceCall"("provider", "providerCallId");

-- CreateIndex
CREATE INDEX "VoiceCallEvent_callId_occurredAt_idx" ON "VoiceCallEvent"("callId", "occurredAt");

-- CreateIndex
CREATE INDEX "VoiceCallEvent_organizationId_occurredAt_idx" ON "VoiceCallEvent"("organizationId", "occurredAt");

-- CreateIndex
CREATE INDEX "CallConsent_workspaceId_e164_idx" ON "CallConsent"("workspaceId", "e164");

-- CreateIndex
CREATE INDEX "CallConsent_organizationId_kind_idx" ON "CallConsent"("organizationId", "kind");

-- CreateIndex
CREATE INDEX "CallingCampaign_organizationId_workspaceId_status_idx" ON "CallingCampaign"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "CallingCampaignRecipient_campaignId_status_nextAttemptAt_idx" ON "CallingCampaignRecipient"("campaignId", "status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallingCampaignRecipient_campaignId_e164_key" ON "CallingCampaignRecipient"("campaignId", "e164");

-- CreateIndex
CREATE INDEX "Contact_workspaceId_phoneE164_idx" ON "Contact"("workspaceId", "phoneE164");

-- AddForeignKey
ALTER TABLE "VoiceOrgSettings" ADD CONSTRAINT "VoiceOrgSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceAgentProfile" ADD CONSTRAINT "VoiceAgentProfile_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AIAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoicePhoneNumber" ADD CONSTRAINT "VoicePhoneNumber_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCall" ADD CONSTRAINT "VoiceCall_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCallEvent" ADD CONSTRAINT "VoiceCallEvent_callId_fkey" FOREIGN KEY ("callId") REFERENCES "VoiceCall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallConsent" ADD CONSTRAINT "CallConsent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallingCampaign" ADD CONSTRAINT "CallingCampaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallingCampaignRecipient" ADD CONSTRAINT "CallingCampaignRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "CallingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

