-- AlterTable
ALTER TABLE "ConnectorConnection" ADD COLUMN     "isShared" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "authorId" UUID;

-- CreateIndex
CREATE INDEX "EmailMessage_authorId_idx" ON "EmailMessage"("authorId");

-- AddForeignKey
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Until now only the mailbox owner could write in a conversation.
UPDATE "EmailMessage" m SET "authorId" = t."ownerId"
FROM "EmailThread" t WHERE t."id" = m."threadId" AND m."direction" = 'OUTBOUND';

-- Prisma cannot express this. One mailbox at most is shared with the team.
CREATE UNIQUE INDEX "ConnectorConnection_shared_key" ON "ConnectorConnection" ("connectorKey") WHERE "isShared";
