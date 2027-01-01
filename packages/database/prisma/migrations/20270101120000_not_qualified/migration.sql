-- AlterEnum
ALTER TYPE "StageCategory" ADD VALUE 'NOT_QUALIFIED' AFTER 'QUALIFIED';

-- AlterEnum
ALTER TYPE "ConversionMilestone" ADD VALUE 'NOT_QUALIFIED';

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "notQualifiedAt" TIMESTAMP(3);
