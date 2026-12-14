-- AlterTable
ALTER TABLE "Integration"
  ADD COLUMN "encryptedWebhookSecret" TEXT,
  ADD COLUMN "webhookSecretVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "webhookSecretRotatedAt" TIMESTAMP(3);
