-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN "contentSha256" TEXT;

-- CreateIndex
CREATE INDEX "Receipt_contentSha256_idx" ON "Receipt"("contentSha256");
