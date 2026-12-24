-- AlterTable
ALTER TABLE "User" ADD COLUMN "twoFactorSecret" TEXT,
ADD COLUMN "twoFactorEnabledAt" TIMESTAMP(3),
ADD COLUMN "twoFactorLastStep" INTEGER,
ADD COLUMN "twoFactorRecoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "requireTwoFactor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN "billingInterval" TEXT NOT NULL DEFAULT 'MONTH',
ADD COLUMN "creditsRenewAt" TIMESTAMP(3);

-- Customers could mark their own numbers as verified. From now on an admin does it, so start over.
UPDATE "PhoneNumber" SET "verifiedCallerId" = false WHERE "verifiedCallerId";
