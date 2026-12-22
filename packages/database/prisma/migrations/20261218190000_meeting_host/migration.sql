-- AlterTable
ALTER TABLE "User" ADD COLUMN     "jobTitle" TEXT,
ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "detailsSentAt" TIMESTAMP(3),
ADD COLUMN     "hostId" UUID;

-- AlterTable
ALTER TABLE "MeetingType" ADD COLUMN     "hostId" UUID;

-- AlterTable
ALTER TABLE "BookingPage" ADD COLUMN     "sendDetails" BOOLEAN NOT NULL DEFAULT true;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingType" ADD CONSTRAINT "MeetingType_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
