-- Receipt has no rows yet (no route wrote to it before this migration), so NOT NULL columns are safe.
-- DropForeignKey
ALTER TABLE "Receipt" DROP CONSTRAINT "Receipt_lineItemId_fkey";

-- AlterTable
ALTER TABLE "LineItem" ADD COLUMN     "details" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "fileName" TEXT NOT NULL,
ADD COLUMN     "reportId" UUID NOT NULL,
ALTER COLUMN "lineItemId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Receipt_blobPath_key" ON "Receipt"("blobPath");

-- CreateIndex
CREATE INDEX "Receipt_reportId_idx" ON "Receipt"("reportId");

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ExpenseReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_lineItemId_fkey" FOREIGN KEY ("lineItemId") REFERENCES "LineItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

