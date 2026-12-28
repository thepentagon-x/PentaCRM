-- AlterTable
ALTER TABLE "ConversionEvent" ADD COLUMN     "nextAttemptAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ConversionEvent_status_nextAttemptAt_idx" ON "ConversionEvent"("status", "nextAttemptAt");
