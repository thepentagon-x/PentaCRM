-- AlterTable
ALTER TABLE "AutomationExecution" ADD COLUMN "authorizedById" UUID;

-- Runs that are still waiting keep the person who answered for them until now.
UPDATE "AutomationExecution" e SET "authorizedById" = a."savedById"
FROM "Automation" a WHERE a.id = e."automationId" AND e."finishedAt" IS NULL;
