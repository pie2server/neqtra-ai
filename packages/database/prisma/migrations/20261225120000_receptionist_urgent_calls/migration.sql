-- AlterTable
ALTER TABLE "Receptionist" ADD COLUMN "urgentInfo" TEXT NOT NULL DEFAULT '';

-- Every receptionist learns to recognise urgent calls: the next sync sends the new text to the voice server
UPDATE "Receptionist" SET "published" = false;
