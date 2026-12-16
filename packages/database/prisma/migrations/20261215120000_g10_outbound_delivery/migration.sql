-- G10 / G10.2 outbound delivery. First applied to the dev database (neqtra_ai) on 2026-12-15; not applied to production.
-- Generated with: prisma migrate diff --from-schema-datamodel <schema before G10> --to-schema-datamodel prisma/schema.prisma --script
-- Additive only: no existing column or row is changed. Needs PostgreSQL >= 12 (ALTER TYPE ... ADD VALUE inside the migration transaction).
-- G10.2: idempotency is unique per (organizationId, idempotencyScope, idempotencyKey); the scope is a workspace id or 'org', never NULL.

-- CreateEnum
CREATE TYPE "OutboundDeliveryState" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN');

-- AlterEnum
ALTER TYPE "MessageDeliveryStatus" ADD VALUE 'UNKNOWN';

-- CreateTable
CREATE TABLE "OutboundDelivery" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "idempotencyScope" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "conversationId" UUID,
    "contactId" UUID NOT NULL,
    "approvalRequestId" UUID,
    "enrollmentId" UUID,
    "senderUserId" UUID,
    "messageId" UUID,
    "channel" TEXT NOT NULL,
    "recipientAddress" TEXT NOT NULL,
    "subject" TEXT,
    "bodyText" TEXT NOT NULL,
    "bodyHtml" TEXT,
    "threadId" TEXT,
    "state" "OutboundDeliveryState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "dispatchStartedAt" TIMESTAMP(3),
    "providerName" TEXT,
    "providerMessageId" TEXT,
    "providerAcceptedAt" TIMESTAMP(3),
    "providerHttpStatus" INTEGER,
    "failureCode" TEXT,
    "lastError" TEXT,
    "metadata" JSONB,
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" UUID,
    "reconciliationEvidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutboundDelivery_messageId_key" ON "OutboundDelivery"("messageId");

-- CreateIndex
CREATE INDEX "OutboundDelivery_state_leaseExpiresAt_idx" ON "OutboundDelivery"("state", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_state_updatedAt_idx" ON "OutboundDelivery"("state", "updatedAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_organizationId_state_idx" ON "OutboundDelivery"("organizationId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundDelivery_organizationId_idempotencyScope_idempotenc_key" ON "OutboundDelivery"("organizationId", "idempotencyScope", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

