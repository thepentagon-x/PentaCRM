-- AlterTable
ALTER TABLE "User" ADD COLUMN "automatedEmail" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN "isAutomated" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN "savedById" UUID;

-- Until someone saves an automation again, its author answers for it.
UPDATE "Automation" SET "savedById" = "createdById";
