-- CreateEnum
CREATE TYPE "CallDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "CallMode" AS ENUM ('MANUAL', 'CLICK_TO_CALL', 'POWER_DIALER', 'AI_VOICE');

-- CreateEnum
CREATE TYPE "CallLifecycleStatus" AS ENUM ('QUEUED', 'VALIDATING', 'RESERVED', 'INITIATING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD', 'TRANSFERRING', 'COMPLETED', 'BUSY', 'NO_ANSWER', 'REJECTED', 'CANCELLED', 'FAILED', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "CallDispositionType" AS ENUM ('INTERESTED', 'NOT_INTERESTED', 'QUALIFIED', 'MEETING_BOOKED', 'CALLBACK_REQUESTED', 'NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'VOICEMAIL', 'DO_NOT_CALL', 'EXISTING_CUSTOMER', 'FOLLOW_UP_REQUIRED');

-- CreateEnum
CREATE TYPE "DialerSessionStatus" AS ENUM ('IDLE', 'ACTIVE', 'PAUSED', 'STOPPED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "DialerQueueItemStatus" AS ENUM ('QUEUED', 'RESERVED', 'DIALING', 'COMPLETED', 'FAILED', 'SKIPPED', 'REMOVED');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('UNKNOWN', 'GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "PhoneNumberStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'DISABLED');

-- CreateTable
CREATE TABLE "TelephonyProvider" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "name" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "configJson" JSONB,
    "secretEnc" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelephonyProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SipTrunk" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "telephonyProviderId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sipHost" TEXT NOT NULL,
    "sipPort" INTEGER NOT NULL DEFAULT 5060,
    "transport" TEXT NOT NULL DEFAULT 'UDP',
    "username" TEXT,
    "passwordEnc" TEXT,
    "allowedCountries" TEXT[] DEFAULT ARRAY['US', 'CA', 'IN', 'GB']::TEXT[],
    "maxConcurrentCalls" INTEGER NOT NULL DEFAULT 10,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SipTrunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SipEndpoint" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sipUsername" TEXT NOT NULL,
    "sipPasswordEnc" TEXT NOT NULL,
    "sipDomain" TEXT NOT NULL DEFAULT 'neqtra.local',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastRegisteredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SipEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhoneNumber" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID,
    "telephonyProviderId" UUID,
    "sipTrunkId" UUID,
    "e164Number" TEXT NOT NULL,
    "friendlyName" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL DEFAULT 'US',
    "inboundEnabled" BOOLEAN NOT NULL DEFAULT true,
    "outboundEnabled" BOOLEAN NOT NULL DEFAULT true,
    "verifiedCallerId" BOOLEAN NOT NULL DEFAULT false,
    "status" "PhoneNumberStatus" NOT NULL DEFAULT 'ACTIVE',
    "routingRulesJson" JSONB,
    "monthlyRentalCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhoneNumber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhoneNumberAssignment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "phoneNumberId" UUID NOT NULL,
    "assignedUserId" UUID,
    "voiceAgentId" UUID,
    "isDefaultOut" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhoneNumberAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DialerList" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DialerList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DialerLead" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "listId" UUID,
    "contactId" UUID,
    "leadId" UUID,
    "sequenceId" UUID,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL DEFAULT '',
    "phoneE164" TEXT NOT NULL,
    "email" TEXT,
    "company" TEXT,
    "country" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "assignedSdrUserId" UUID,
    "consentStatus" "ConsentStatus" NOT NULL DEFAULT 'UNKNOWN',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "lastCallStatus" "CallLifecycleStatus",
    "lastContactedAt" TIMESTAMP(3),
    "nextCallbackAt" TIMESTAMP(3),
    "queueStatus" "DialerQueueItemStatus" NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DialerLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DialerSession" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "listId" UUID,
    "mode" "CallMode" NOT NULL DEFAULT 'POWER_DIALER',
    "callerIdNumberId" UUID,
    "voiceAgentId" UUID,
    "status" "DialerSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "callsAttempted" INTEGER NOT NULL DEFAULT 0,
    "callsConnected" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DialerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DialerQueueItem" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "dialerSessionId" UUID,
    "dialerLeadId" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" "DialerQueueItemStatus" NOT NULL DEFAULT 'QUEUED',
    "reservedById" UUID,
    "reservedAt" TIMESTAMP(3),
    "attemptsCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DialerQueueItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallSession" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "dialerSessionId" UUID,
    "dialerLeadId" UUID,
    "contactId" UUID,
    "leadId" UUID,
    "conversationId" UUID,
    "userId" UUID,
    "voiceAgentId" UUID,
    "direction" "CallDirection" NOT NULL DEFAULT 'OUTBOUND',
    "mode" "CallMode" NOT NULL DEFAULT 'MANUAL',
    "fromNumber" TEXT NOT NULL,
    "toNumber" TEXT NOT NULL,
    "providerName" TEXT NOT NULL DEFAULT 'ASTERISK_ARI',
    "providerCallId" TEXT,
    "idempotencyKey" TEXT,
    "status" "CallLifecycleStatus" NOT NULL DEFAULT 'QUEUED',
    "disposition" "CallDispositionType",
    "dispositionNotes" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "billableSec" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostMicros" INTEGER NOT NULL DEFAULT 0,
    "finalCostMicros" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "eventType" TEXT NOT NULL,
    "fromStatus" "CallLifecycleStatus",
    "toStatus" "CallLifecycleStatus",
    "providerEventId" TEXT,
    "payloadJson" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallAttempt" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "providerName" TEXT NOT NULL,
    "sipStatusCode" INTEGER,
    "hangupCause" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "CallAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallDisposition" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "disposition" "CallDispositionType" NOT NULL,
    "notes" TEXT,
    "aiSuggested" BOOLEAN NOT NULL DEFAULT false,
    "validatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallDisposition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallRecording" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "storageBucket" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'audio/wav',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "consentVerified" BOOLEAN NOT NULL DEFAULT false,
    "retentionUntil" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallRecording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallTranscript" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'faster-whisper',
    "language" TEXT NOT NULL DEFAULT 'en',
    "fullText" TEXT NOT NULL,
    "segmentsJson" JSONB,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallTranscript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallSummary" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "summaryText" TEXT NOT NULL,
    "detectedIntent" TEXT,
    "leadInterest" TEXT,
    "qualificationJson" JSONB,
    "objectionsJson" JSONB,
    "recommendedAction" TEXT,
    "optOutDetected" BOOLEAN NOT NULL DEFAULT false,
    "meetingRequested" BOOLEAN NOT NULL DEFAULT false,
    "callbackRequested" BOOLEAN NOT NULL DEFAULT false,
    "confidenceScore" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallSummary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAgent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "aiAgentId" UUID,
    "name" TEXT NOT NULL,
    "dograhWorkflowId" INTEGER,
    "language" TEXT NOT NULL DEFAULT 'en-US',
    "voiceProvider" TEXT NOT NULL DEFAULT 'piper',
    "voiceId" TEXT NOT NULL DEFAULT 'en_US-lessac-medium',
    "sttProvider" TEXT NOT NULL DEFAULT 'faster-whisper',
    "llmProvider" TEXT NOT NULL DEFAULT 'neqtra-gateway',
    "systemScript" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceAgent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAgentVersion" (
    "id" UUID NOT NULL,
    "voiceAgentId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "configJson" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceAgentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAgentExecution" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "voiceAgentId" UUID NOT NULL,
    "callSessionId" UUID,
    "dograhRunId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "avgLatencyMs" INTEGER,
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceAgentExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallbackTask" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "dialerLeadId" UUID NOT NULL,
    "assignedUserId" UUID,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallbackTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallingPolicy" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callingStartHour" INTEGER NOT NULL DEFAULT 9,
    "callingEndHour" INTEGER NOT NULL DEFAULT 18,
    "allowedCountries" TEXT[] DEFAULT ARRAY['US', 'CA', 'GB', 'IN']::TEXT[],
    "maxConcurrentCalls" INTEGER NOT NULL DEFAULT 3,
    "maxCallDurationSec" INTEGER NOT NULL DEFAULT 1800,
    "dailyCallLimit" INTEGER NOT NULL DEFAULT 500,
    "dailySpendLimitCents" INTEGER NOT NULL DEFAULT 10000,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "recordingConsentNotice" BOOLEAN NOT NULL DEFAULT true,
    "recordingRetentionDays" INTEGER NOT NULL DEFAULT 90,
    "aiVoiceCallingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "outboundCallingDisabled" BOOLEAN NOT NULL DEFAULT false,
    "defaultCallerIdNumberId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallingPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "status" "ConsentStatus" NOT NULL DEFAULT 'UNKNOWN',
    "source" TEXT,
    "recordedById" UUID,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoNotCallEntry" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID,
    "phoneE164" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'DO_NOT_CALL',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "addedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoNotCallEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelephonyRateCard" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "countryCode" TEXT NOT NULL,
    "direction" "CallDirection" NOT NULL DEFAULT 'OUTBOUND',
    "billingIncrementSec" INTEGER NOT NULL DEFAULT 60,
    "telephonyPerMinMicros" INTEGER NOT NULL DEFAULT 15000,
    "aiVoicePerMinMicros" INTEGER NOT NULL DEFAULT 60000,
    "transcriptionPerMinMicros" INTEGER NOT NULL DEFAULT 6000,
    "providerCostPerMinMicros" INTEGER NOT NULL DEFAULT 8000,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelephonyRateCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelephonyUsageEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "usageType" TEXT NOT NULL,
    "quantitySec" INTEGER NOT NULL DEFAULT 0,
    "amountMicros" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelephonyUsageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelephonyCostRecord" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "callSessionId" UUID NOT NULL,
    "providerCostMicros" INTEGER NOT NULL DEFAULT 0,
    "customerChargeMicros" INTEGER NOT NULL DEFAULT 0,
    "marginMicros" INTEGER NOT NULL DEFAULT 0,
    "reconciledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelephonyCostRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TelephonyProvider_organizationId_status_idx" ON "TelephonyProvider"("organizationId", "status");

-- CreateIndex
CREATE INDEX "SipTrunk_organizationId_enabled_idx" ON "SipTrunk"("organizationId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "SipEndpoint_sipUsername_key" ON "SipEndpoint"("sipUsername");

-- CreateIndex
CREATE INDEX "SipEndpoint_organizationId_workspaceId_idx" ON "SipEndpoint"("organizationId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "SipEndpoint_organizationId_workspaceId_userId_key" ON "SipEndpoint"("organizationId", "workspaceId", "userId");

-- CreateIndex
CREATE INDEX "PhoneNumber_organizationId_workspaceId_status_idx" ON "PhoneNumber"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneNumber_organizationId_e164Number_key" ON "PhoneNumber"("organizationId", "e164Number");

-- CreateIndex
CREATE INDEX "PhoneNumberAssignment_organizationId_workspaceId_idx" ON "PhoneNumberAssignment"("organizationId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneNumberAssignment_workspaceId_phoneNumberId_key" ON "PhoneNumberAssignment"("workspaceId", "phoneNumberId");

-- CreateIndex
CREATE INDEX "DialerList_organizationId_workspaceId_idx" ON "DialerList"("organizationId", "workspaceId");

-- CreateIndex
CREATE INDEX "DialerLead_organizationId_workspaceId_queueStatus_idx" ON "DialerLead"("organizationId", "workspaceId", "queueStatus");

-- CreateIndex
CREATE INDEX "DialerLead_organizationId_workspaceId_assignedSdrUserId_idx" ON "DialerLead"("organizationId", "workspaceId", "assignedSdrUserId");

-- CreateIndex
CREATE INDEX "DialerLead_organizationId_workspaceId_sequenceId_idx" ON "DialerLead"("organizationId", "workspaceId", "sequenceId");

-- CreateIndex
CREATE UNIQUE INDEX "DialerLead_workspaceId_phoneE164_key" ON "DialerLead"("workspaceId", "phoneE164");

-- CreateIndex
CREATE INDEX "DialerSession_organizationId_workspaceId_status_idx" ON "DialerSession"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "DialerSession_userId_status_idx" ON "DialerSession"("userId", "status");

-- CreateIndex
CREATE INDEX "DialerQueueItem_organizationId_workspaceId_status_position_idx" ON "DialerQueueItem"("organizationId", "workspaceId", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "CallSession_providerCallId_key" ON "CallSession"("providerCallId");

-- CreateIndex
CREATE UNIQUE INDEX "CallSession_idempotencyKey_key" ON "CallSession"("idempotencyKey");

-- CreateIndex
CREATE INDEX "CallSession_organizationId_workspaceId_createdAt_idx" ON "CallSession"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "CallSession_organizationId_workspaceId_status_idx" ON "CallSession"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "CallSession_organizationId_toNumber_idx" ON "CallSession"("organizationId", "toNumber");

-- CreateIndex
CREATE INDEX "CallEvent_callSessionId_occurredAt_idx" ON "CallEvent"("callSessionId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallEvent_callSessionId_providerEventId_key" ON "CallEvent"("callSessionId", "providerEventId");

-- CreateIndex
CREATE INDEX "CallAttempt_callSessionId_idx" ON "CallAttempt"("callSessionId");

-- CreateIndex
CREATE INDEX "CallDisposition_organizationId_workspaceId_disposition_idx" ON "CallDisposition"("organizationId", "workspaceId", "disposition");

-- CreateIndex
CREATE UNIQUE INDEX "CallRecording_storageKey_key" ON "CallRecording"("storageKey");

-- CreateIndex
CREATE INDEX "CallRecording_organizationId_workspaceId_createdAt_idx" ON "CallRecording"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallTranscript_callSessionId_key" ON "CallTranscript"("callSessionId");

-- CreateIndex
CREATE INDEX "CallTranscript_organizationId_workspaceId_idx" ON "CallTranscript"("organizationId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "CallSummary_callSessionId_key" ON "CallSummary"("callSessionId");

-- CreateIndex
CREATE INDEX "CallSummary_organizationId_workspaceId_idx" ON "CallSummary"("organizationId", "workspaceId");

-- CreateIndex
CREATE INDEX "VoiceAgent_organizationId_workspaceId_enabled_idx" ON "VoiceAgent"("organizationId", "workspaceId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceAgentVersion_voiceAgentId_version_key" ON "VoiceAgentVersion"("voiceAgentId", "version");

-- CreateIndex
CREATE INDEX "VoiceAgentExecution_organizationId_workspaceId_createdAt_idx" ON "VoiceAgentExecution"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "CallbackTask_organizationId_workspaceId_status_scheduledFor_idx" ON "CallbackTask"("organizationId", "workspaceId", "status", "scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "CallingPolicy_workspaceId_key" ON "CallingPolicy"("workspaceId");

-- CreateIndex
CREATE INDEX "CallingPolicy_organizationId_idx" ON "CallingPolicy"("organizationId");

-- CreateIndex
CREATE INDEX "ContactConsent_organizationId_workspaceId_status_idx" ON "ContactConsent"("organizationId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ContactConsent_workspaceId_phoneE164_key" ON "ContactConsent"("workspaceId", "phoneE164");

-- CreateIndex
CREATE INDEX "DoNotCallEntry_organizationId_phoneE164_idx" ON "DoNotCallEntry"("organizationId", "phoneE164");

-- CreateIndex
CREATE UNIQUE INDEX "DoNotCallEntry_organizationId_phoneE164_key" ON "DoNotCallEntry"("organizationId", "phoneE164");

-- CreateIndex
CREATE UNIQUE INDEX "TelephonyRateCard_organizationId_countryCode_direction_key" ON "TelephonyRateCard"("organizationId", "countryCode", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "TelephonyUsageEvent_idempotencyKey_key" ON "TelephonyUsageEvent"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TelephonyUsageEvent_organizationId_workspaceId_createdAt_idx" ON "TelephonyUsageEvent"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelephonyCostRecord_callSessionId_key" ON "TelephonyCostRecord"("callSessionId");

-- CreateIndex
CREATE INDEX "TelephonyCostRecord_organizationId_reconciledAt_idx" ON "TelephonyCostRecord"("organizationId", "reconciledAt");

-- AddForeignKey
ALTER TABLE "SipTrunk" ADD CONSTRAINT "SipTrunk_telephonyProviderId_fkey" FOREIGN KEY ("telephonyProviderId") REFERENCES "TelephonyProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneNumber" ADD CONSTRAINT "PhoneNumber_telephonyProviderId_fkey" FOREIGN KEY ("telephonyProviderId") REFERENCES "TelephonyProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneNumber" ADD CONSTRAINT "PhoneNumber_sipTrunkId_fkey" FOREIGN KEY ("sipTrunkId") REFERENCES "SipTrunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneNumberAssignment" ADD CONSTRAINT "PhoneNumberAssignment_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DialerLead" ADD CONSTRAINT "DialerLead_listId_fkey" FOREIGN KEY ("listId") REFERENCES "DialerList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DialerQueueItem" ADD CONSTRAINT "DialerQueueItem_dialerSessionId_fkey" FOREIGN KEY ("dialerSessionId") REFERENCES "DialerSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DialerQueueItem" ADD CONSTRAINT "DialerQueueItem_dialerLeadId_fkey" FOREIGN KEY ("dialerLeadId") REFERENCES "DialerLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallSession" ADD CONSTRAINT "CallSession_dialerSessionId_fkey" FOREIGN KEY ("dialerSessionId") REFERENCES "DialerSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallEvent" ADD CONSTRAINT "CallEvent_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallAttempt" ADD CONSTRAINT "CallAttempt_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallDisposition" ADD CONSTRAINT "CallDisposition_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallRecording" ADD CONSTRAINT "CallRecording_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallTranscript" ADD CONSTRAINT "CallTranscript_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallSummary" ADD CONSTRAINT "CallSummary_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceAgentVersion" ADD CONSTRAINT "VoiceAgentVersion_voiceAgentId_fkey" FOREIGN KEY ("voiceAgentId") REFERENCES "VoiceAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceAgentExecution" ADD CONSTRAINT "VoiceAgentExecution_voiceAgentId_fkey" FOREIGN KEY ("voiceAgentId") REFERENCES "VoiceAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallbackTask" ADD CONSTRAINT "CallbackTask_dialerLeadId_fkey" FOREIGN KEY ("dialerLeadId") REFERENCES "DialerLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

