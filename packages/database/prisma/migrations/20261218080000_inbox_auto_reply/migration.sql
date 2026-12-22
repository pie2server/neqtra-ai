-- CreateEnum
CREATE TYPE "AutoReplyMode" AS ENUM ('OFF', 'DRAFT', 'SEND');

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "autoReplyMode" "AutoReplyMode" NOT NULL DEFAULT 'OFF',
ADD COLUMN     "autoReplySince" TIMESTAMP(3);

