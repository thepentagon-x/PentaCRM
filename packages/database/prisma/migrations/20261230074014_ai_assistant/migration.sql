-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "aiLabel" TEXT,
ADD COLUMN     "aiReason" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "aiEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "aiMonthlyLimit" DECIMAL(10,2) NOT NULL DEFAULT 20,
ADD COLUMN     "aiProblem" TEXT,
ADD COLUMN     "aiProblemAt" TIMESTAMP(3),
ADD COLUMN     "aiReadsMessages" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "aiSortsNewLeads" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "feature" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "cacheReadTokens" INTEGER NOT NULL,
    "cacheWriteTokens" INTEGER NOT NULL,
    "cost" DECIMAL(12,8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_userId_idx" ON "AiUsage"("userId");

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The labels are fixed. Prisma cannot say so for a text column.
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_aiLabel_known" CHECK ("aiLabel" IN ('HOT', 'NORMAL', 'LOW', 'SPAM'));

-- The built-in roles may use the AI. Roles people made themselves stay as they are.
UPDATE "Role" SET permissions = array_append(permissions, 'ai.use')
WHERE key IN ('admin', 'manager', 'sales') AND NOT 'ai.use' = ANY(permissions);
