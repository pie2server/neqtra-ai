-- AlterTable
ALTER TABLE "Receptionist" ADD COLUMN "speakingStyle" TEXT NOT NULL DEFAULT 'friendly',
ADD COLUMN "openingHours" TEXT NOT NULL DEFAULT '',
ADD COLUMN "departments" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "callerDetails" TEXT[] DEFAULT ARRAY[]::TEXT[];
