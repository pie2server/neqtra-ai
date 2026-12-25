-- CreateEnum
CREATE TYPE "MailFolder" AS ENUM ('INBOX', 'PROMOTIONS', 'MARKETING', 'SPAM', 'TRASH');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "folder" "MailFolder" NOT NULL DEFAULT 'INBOX',
ADD COLUMN     "folderLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "folderReason" TEXT,
ADD COLUMN     "lastMessageDirection" "MessageDirection";

-- CreateTable
CREATE TABLE "InboxFolderRule" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "matchType" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "folder" "MailFolder" NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxFolderRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InboxFolderRule_workspaceId_matchType_value_key" ON "InboxFolderRule"("workspaceId", "matchType", "value");

-- CreateIndex
CREATE INDEX "Conversation_workspaceId_folder_lastMessageAt_idx" ON "Conversation"("workspaceId", "folder", "lastMessageAt");

-- AddForeignKey
ALTER TABLE "InboxFolderRule" ADD CONSTRAINT "InboxFolderRule_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill who spoke last, so "Needs reply" works for existing conversations
UPDATE "Conversation" c SET "lastMessageDirection" = m."direction"
FROM (
  SELECT DISTINCT ON ("conversationId") "conversationId", "direction"
  FROM "Message"
  WHERE "direction" <> 'INTERNAL_NOTE'
  ORDER BY "conversationId", "sentAt" DESC, "createdAt" DESC
) m
WHERE m."conversationId" = c."id";
