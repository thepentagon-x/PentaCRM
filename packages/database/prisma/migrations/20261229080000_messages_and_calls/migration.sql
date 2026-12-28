-- AlterTable
ALTER TABLE "User" ADD COLUMN "phone" TEXT;

-- AlterTable
ALTER TABLE "ConnectorConnection" ADD COLUMN "fieldMapping" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "template" JSONB;

-- Prisma would drop the column and add a new one. Renaming keeps its contents.
ALTER TABLE "CallLog" RENAME COLUMN "recordingUrl" TO "recordingId";
