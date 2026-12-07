import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  confirmReceiptRequestSchema,
  createReportRequestSchema,
  lineItemInputSchema,
  MAX_RECEIPT_BYTES,
  receiptUploadRequestSchema,
  updateReportRequestSchema,
  type LineItemData,
  type ReceiptUploadResponse,
  type ReportStatus,
} from '@ledgerly/shared';
import { requireRole } from '../auth/middleware.ts';
import type { PrismaClient } from '../db.ts';
import { forbidden, HttpError, notFound, unauthorized } from '../errors.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { detectReceiptType } from '../receipts/fileType.ts';
import type { OcrResult, ReceiptOcr } from '../receipts/ocr.ts';
import type { ReceiptStorage } from '../receipts/storage.ts';
import {
  canEditReport,
  canReadReport,
  type ReportOwnership,
  type Viewer,
} from '../reports/access.ts';
import {
  detailSelect,
  receiptSelect,
  summarySelect,
  toDetail,
  toReceipt,
  toSummary,
} from '../reports/dto.ts';

export const SAS_TTL_MS = 5 * 60_000;
export const OCR_TIMEOUT_MS = 20_000;

export interface ReportRouteDeps {
  prisma: PrismaClient;
  // Null when receipt storage is not configured; receipt routes then answer 503.
  receipts: ReceiptStorage | null;
  // Null when OCR is not configured; receipts are saved without auto-fill.
  ocr: ReceiptOcr | null;
  now: () => Date;
}

type Tx = Prisma.TransactionClient;

const reportLocked = () =>
  new HttpError(409, 'report_locked', 'This report can no longer be changed');
const receiptsUnavailable = () =>
  new HttpError(503, 'receipts_unavailable', 'Receipt upload is not available right now');
const invalidReceipt = (message: string) => new HttpError(400, 'invalid_receipt', message);

// A malformed id cannot match anything, so it is "not found" rather than a validation error.
function parseId(value: unknown): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw notFound();
  return parsed.data;
}

function viewerOf(req: Request): Viewer {
  if (!req.user) throw unauthorized();
  return req.user;
}

// Non-readers get 404, so nobody can probe which report ids exist.
function assertCanEdit(viewer: Viewer, report: ReportOwnership): void {
  if (report.submitterId !== viewer.id) {
    throw canReadReport(viewer, report) ? forbidden() : notFound();
  }
  if (!canEditReport(viewer, report)) throw reportLocked();
}

async function loadOwnership(db: PrismaClient | Tx, reportId: string) {
  const report = await db.expenseReport.findUnique({
    where: { id: reportId },
    select: { status: true, submitterId: true, submitter: { select: { managerId: true } } },
  });
  if (!report) return null;
  return {
    status: report.status,
    submitterId: report.submitterId,
    submitterManagerId: report.submitter.managerId,
  } satisfies ReportOwnership;
}

// Locks the report row for the rest of the transaction, so an edit and a submit cannot interleave.
async function lockForEdit(tx: Tx, viewer: Viewer, reportId: string): Promise<void> {
  const rows = await tx.$queryRaw<
    { status: ReportStatus; submitterId: string; managerId: string | null }[]
  >`
    SELECT r."status"::text AS "status", r."submitterId"::text AS "submitterId", u."managerId"::text AS "managerId"
    FROM "ExpenseReport" r JOIN "User" u ON u."id" = r."submitterId"
    WHERE r."id" = ${reportId}::uuid
    FOR UPDATE OF r`;
  const row = rows[0];
  if (!row) throw notFound();
  assertCanEdit(viewer, { ...row, submitterManagerId: row.managerId });
}

async function recomputeTotal(tx: Tx, reportId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE "ExpenseReport"
    SET "totalCents" = (SELECT COALESCE(SUM("amountCents"), 0) FROM "LineItem" WHERE "reportId" = ${reportId}::uuid),
        "updatedAt" = now()
    WHERE "id" = ${reportId}::uuid`;
}

// Attaches a receipt from the same report to a line item, detaching whatever it had before.
async function setLineItemReceipt(
  tx: Tx,
  reportId: string,
  lineItemId: string,
  receiptId: string | null,
) {
  await tx.receipt.updateMany({
    where: { lineItemId, ...(receiptId ? { NOT: { id: receiptId } } : {}) },
    data: { lineItemId: null },
  });
  if (!receiptId) return;
  const attached = await tx.receipt.updateMany({
    where: { id: receiptId, reportId, OR: [{ lineItemId: null }, { lineItemId }] },
    data: { lineItemId },
  });
  if (attached.count === 0) throw invalidReceipt('That receipt does not belong to this report');
}

function lineItemData(item: LineItemData) {
  return {
    category: item.category,
    merchant: item.merchant,
    expenseDate: new Date(item.expenseDate),
    amountCents: item.amountCents,
    taxCents: item.taxCents,
    description: item.description || null,
    details: item.details as Prisma.InputJsonValue,
  };
}

export function reportRoutes({ prisma, receipts, ocr, now }: ReportRouteDeps): Router {
  const router = Router();

  async function detail(viewer: Viewer, reportId: string) {
    const row = await prisma.expenseReport.findUnique({
      where: { id: reportId },
      select: detailSelect,
    });
    if (!row) throw notFound();
    const ownership = {
      status: row.status,
      submitterId: row.submitterId,
      submitterManagerId: row.submitter.managerId,
    };
    if (!canReadReport(viewer, ownership)) throw notFound();
    return toDetail(row, canEditReport(viewer, ownership));
  }

  async function readableOwnership(viewer: Viewer, reportId: string) {
    const ownership = await loadOwnership(prisma, reportId);
    if (!ownership || !canReadReport(viewer, ownership)) throw notFound();
    return ownership;
  }

  // ------------------------------------------------------------------ reports

  // The signed-in user's own reports. Approval queues for managers and Finance come with M3.
  router.get('/', async (req, res) => {
    const viewer = viewerOf(req);
    const rows = await prisma.expenseReport.findMany({
      where: { submitterId: viewer.id },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: summarySelect,
    });
    res.json({ reports: rows.map(toSummary) });
  });

  router.post('/', requireRole('Employee'), async (req, res) => {
    const viewer = viewerOf(req);
    const input = createReportRequestSchema.parse(req.body);
    const report = await prisma.$transaction(async (tx) => {
      const created = await tx.expenseReport.create({
        data: { ...input, submitterId: viewer.id },
        select: { id: true, status: true, title: true },
      });
      await tx.auditEvent.create({
        data: {
          reportId: created.id,
          actorId: viewer.id,
          action: 'report.created',
          after: { title: created.title, status: created.status },
          correlationId: String(req.id),
        },
      });
      return created;
    });
    res.status(201).json(await detail(viewer, report.id));
  });

  router.get('/:reportId', async (req, res) => {
    res.json(await detail(viewerOf(req), parseId(req.params.reportId)));
  });

  router.patch('/:reportId', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const input = updateReportRequestSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      await lockForEdit(tx, viewer, reportId);
      await tx.expenseReport.update({ where: { id: reportId }, data: input });
    });
    res.json(await detail(viewer, reportId));
  });

  // ------------------------------------------------------------------ line items

  router.post('/:reportId/line-items', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const input = lineItemInputSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      await lockForEdit(tx, viewer, reportId);
      const item = await tx.lineItem.create({
        data: { reportId, ...lineItemData(input) },
        select: { id: true },
      });
      if (input.receiptId) await setLineItemReceipt(tx, reportId, item.id, input.receiptId);
      await recomputeTotal(tx, reportId);
    });
    res.status(201).json(await detail(viewer, reportId));
  });

  router.put('/:reportId/line-items/:lineItemId', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const lineItemId = parseId(req.params.lineItemId);
    const input = lineItemInputSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      await lockForEdit(tx, viewer, reportId);
      const updated = await tx.lineItem.updateMany({
        where: { id: lineItemId, reportId },
        data: lineItemData(input),
      });
      if (updated.count === 0) throw notFound();
      await setLineItemReceipt(tx, reportId, lineItemId, input.receiptId);
      await recomputeTotal(tx, reportId);
    });
    res.json(await detail(viewer, reportId));
  });

  router.delete('/:reportId/line-items/:lineItemId', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const lineItemId = parseId(req.params.lineItemId);
    await prisma.$transaction(async (tx) => {
      await lockForEdit(tx, viewer, reportId);
      // Its receipt (if any) stays on the report, unattached, and can be reused.
      const deleted = await tx.lineItem.deleteMany({ where: { id: lineItemId, reportId } });
      if (deleted.count === 0) throw notFound();
      await recomputeTotal(tx, reportId);
    });
    res.json(await detail(viewer, reportId));
  });

  // ------------------------------------------------------------------ receipts

  // Step 1: a write-only SAS URL for one new blob under this report. The browser uploads directly.
  router.post('/:reportId/receipts/upload-url', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const input = receiptUploadRequestSchema.parse(req.body);
    const ownership = await loadOwnership(prisma, reportId);
    if (!ownership) throw notFound();
    assertCanEdit(viewer, ownership);
    if (!receipts) throw receiptsUnavailable();

    const blobPath = `${reportId}/${randomUUID()}`;
    const expiresAt = new Date(now().getTime() + SAS_TTL_MS);
    const body: ReceiptUploadResponse = {
      uploadUrl: await receipts.uploadUrl(blobPath, expiresAt),
      blobPath,
      expiresAt: expiresAt.toISOString(),
      headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': input.contentType },
    };
    res.json(body);
  });

  // Step 2: the API checks the uploaded file itself, runs OCR, and records the receipt.
  router.post('/:reportId/receipts', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const input = confirmReceiptRequestSchema.parse(req.body);
    const ownership = await loadOwnership(prisma, reportId);
    if (!ownership) throw notFound();
    assertCanEdit(viewer, ownership);
    if (!receipts) throw receiptsUnavailable();

    // Upload URLs are only issued under the report's own folder.
    if (!input.blobPath.startsWith(`${reportId}/`)) throw invalidReceipt('Unknown upload');
    if (
      await prisma.receipt.findUnique({ where: { blobPath: input.blobPath }, select: { id: true } })
    ) {
      throw new HttpError(409, 'receipt_exists', 'This upload was already saved');
    }

    const blob = await receipts.download(input.blobPath, MAX_RECEIPT_BYTES);
    if (!blob) throw invalidReceipt('The upload did not finish. Please try again.');
    const contentType = blob.bytes && detectReceiptType(blob.bytes);
    if (!blob.bytes || !contentType) {
      await receipts.delete(input.blobPath);
      throw invalidReceipt(
        blob.bytes ? 'Receipts must be a JPEG, PNG or PDF file' : 'Receipts can be at most 10 MB',
      );
    }

    // OCR is a convenience: if it fails or is slow, the receipt is saved and the user types the values.
    let result: OcrResult | null = null;
    if (ocr) {
      try {
        result = await ocr.analyze(blob.bytes, AbortSignal.timeout(OCR_TIMEOUT_MS));
      } catch (err) {
        req.log.warn({ err }, 'receipt OCR failed; saving without auto-fill');
      }
    }

    const receipt = await prisma.receipt.create({
      data: {
        reportId,
        blobPath: input.blobPath,
        fileName: input.fileName,
        contentType,
        sizeBytes: blob.sizeBytes,
        ocrJson: result
          ? ({
              model: 'prebuilt-receipt',
              fields: result.fields,
              document: result.raw,
            } as Prisma.InputJsonValue)
          : undefined,
        ocrConfidence: result?.fields.confidence ?? null,
      },
      select: receiptSelect,
    });
    res.status(201).json(toReceipt(receipt));
  });

  // A short-lived read URL, for anyone allowed to see the report.
  router.get('/:reportId/receipts/:receiptId/url', async (req, res) => {
    const viewer = viewerOf(req);
    const reportId = parseId(req.params.reportId);
    const receiptId = parseId(req.params.receiptId);
    await readableOwnership(viewer, reportId);
    const receipt = await prisma.receipt.findFirst({
      where: { id: receiptId, reportId },
      select: { blobPath: true, contentType: true },
    });
    if (!receipt) throw notFound();
    if (!receipts) throw receiptsUnavailable();

    const expiresAt = new Date(now().getTime() + SAS_TTL_MS);
    res.json({
      url: await receipts.readUrl(receipt.blobPath, receipt.contentType, expiresAt),
      expiresAt: expiresAt.toISOString(),
    });
  });

  return router;
}
