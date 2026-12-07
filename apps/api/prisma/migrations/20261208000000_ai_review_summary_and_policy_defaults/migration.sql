-- AlterTable
ALTER TABLE "AIReview" ADD COLUMN     "error" TEXT,
ADD COLUMN     "summary" TEXT;

-- CreateIndex
CREATE INDEX "AIReview_status_requestedAt_idx" ON "AIReview"("status", "requestedAt");

-- Hand-written: the routing thresholds row, with the schema defaults ($100 auto-approve, risk 30, $1,000 finance).
INSERT INTO "PolicySettings" ("id", "updatedAt") VALUES (1, now()) ON CONFLICT ("id") DO NOTHING;
