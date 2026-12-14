-- AlterTable
ALTER TABLE "AIUsageRecord"
  ADD COLUMN "creditsDeducted" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AIUsageRecord_idempotencyKey_key" ON "AIUsageRecord"("idempotencyKey");
