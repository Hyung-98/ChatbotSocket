-- AlterTable
ALTER TABLE "ChatUsage" ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "inputTokens" INTEGER,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'chat',
ADD COLUMN     "model" TEXT,
ADD COLUMN     "outputTokens" INTEGER,
ADD COLUMN     "retries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'pending',
ADD COLUMN     "ttftMs" INTEGER;

-- Rows recorded before metrics existed have no outcome; keep them out of success/error rates.
UPDATE "ChatUsage" SET "status" = 'unknown';
