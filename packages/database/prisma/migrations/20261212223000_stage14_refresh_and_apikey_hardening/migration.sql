-- Stage 1.4: Refresh token family reuse detection, API key creator attribution, and Razorpay payload idempotency.

ALTER TABLE "RefreshToken"
  ADD COLUMN IF NOT EXISTS "familyId" UUID,
  ADD COLUMN IF NOT EXISTS "replacedById" UUID;

CREATE INDEX IF NOT EXISTS "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");

ALTER TABLE "APIKey"
  ADD COLUMN IF NOT EXISTS "createdByUserId" UUID;

CREATE INDEX IF NOT EXISTS "APIKey_organizationId_createdByUserId_idx" ON "APIKey"("organizationId", "createdByUserId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'APIKey_createdByUserId_fkey'
  ) THEN
    ALTER TABLE "APIKey"
      ADD CONSTRAINT "APIKey_createdByUserId_fkey"
      FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "BillingWebhookEvent"
  ADD COLUMN IF NOT EXISTS "payloadHash" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "BillingWebhookEvent_provider_payloadHash_key"
  ON "BillingWebhookEvent"("provider", "payloadHash");
