-- CreateEnum
CREATE TYPE "AgentBookingMode" AS ENUM ('OFF', 'APPROVAL', 'AUTO');

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "proposedMeeting" JSONB;

-- AlterTable
ALTER TABLE "BookingPage" ADD COLUMN     "agentBooking" "AgentBookingMode" NOT NULL DEFAULT 'APPROVAL',
ADD COLUMN     "dateOverrides" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "extraCalendars" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reminderMinutes" INTEGER[] DEFAULT ARRAY[1440, 60]::INTEGER[],
ADD COLUMN     "reminderSubject" TEXT,
ADD COLUMN     "reminderText" TEXT,
ADD COLUMN     "remindersOn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "guestTimezone" TEXT,
ADD COLUMN     "meetingTypeId" UUID,
ADD COLUMN     "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "MeetingType" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "durationMin" INTEGER NOT NULL DEFAULT 30,
    "workingHours" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingReminder" (
    "id" UUID NOT NULL,
    "meetingId" UUID NOT NULL,
    "minutesBefore" INTEGER NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingReminder_pkey" PRIMARY KEY ("id")
);

-- The single meeting of each existing page becomes its first meeting type
INSERT INTO "MeetingType" ("id", "workspaceId", "slug", "name", "description", "durationMin", "updatedAt")
SELECT gen_random_uuid(), "workspaceId", 'call', "title", "description", "durationMin", CURRENT_TIMESTAMP FROM "BookingPage";

-- AlterTable
ALTER TABLE "BookingPage" DROP COLUMN "title", DROP COLUMN "description", DROP COLUMN "durationMin";

-- CreateIndex
CREATE UNIQUE INDEX "MeetingType_workspaceId_slug_key" ON "MeetingType"("workspaceId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingReminder_meetingId_minutesBefore_startTime_key" ON "MeetingReminder"("meetingId", "minutesBefore", "startTime");

-- AddForeignKey
ALTER TABLE "MeetingType" ADD CONSTRAINT "MeetingType_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingReminder" ADD CONSTRAINT "MeetingReminder_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_meetingTypeId_fkey" FOREIGN KEY ("meetingTypeId") REFERENCES "MeetingType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
