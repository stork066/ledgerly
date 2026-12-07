import {
  lineItemDetailsSchema,
  ocrFieldsSchema,
  receiptContentTypeSchema,
  type Currency,
  type LineItem,
  type Receipt,
  type ReportDetail,
  type ReportSummary,
} from '@ledgerly/shared';
import type { Prisma } from '../generated/prisma/client.ts';

// Prisma `select`s and the mapping from database rows to the shared response shapes.

export const receiptSelect = {
  id: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  lineItemId: true,
  ocrJson: true,
  createdAt: true,
} satisfies Prisma.ReceiptSelect;

export const summarySelect = {
  id: true,
  reportNumber: true,
  title: true,
  status: true,
  currency: true,
  totalCents: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  submitter: { select: { id: true, name: true } },
  _count: { select: { lineItems: true } },
} satisfies Prisma.ExpenseReportSelect;

export const detailSelect = {
  ...summarySelect,
  businessPurpose: true,
  submitterId: true,
  submitter: { select: { id: true, name: true, managerId: true } },
  lineItems: {
    orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      category: true,
      merchant: true,
      expenseDate: true,
      amountCents: true,
      taxCents: true,
      description: true,
      details: true,
      receipt: { select: receiptSelect },
    },
  },
  receipts: { where: { lineItemId: null }, orderBy: { createdAt: 'asc' }, select: receiptSelect },
} satisfies Prisma.ExpenseReportSelect;

type ReceiptRow = Prisma.ReceiptGetPayload<{ select: typeof receiptSelect }>;
type SummaryRow = Prisma.ExpenseReportGetPayload<{ select: typeof summarySelect }>;
type DetailRow = Prisma.ExpenseReportGetPayload<{ select: typeof detailSelect }>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export function toReceipt(row: ReceiptRow): Receipt {
  const ocr = ocrFieldsSchema.safeParse((row.ocrJson as { fields?: unknown } | null)?.fields);
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: receiptContentTypeSchema.parse(row.contentType),
    sizeBytes: row.sizeBytes,
    lineItemId: row.lineItemId,
    ocr: ocr.success ? ocr.data : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toSummary(row: SummaryRow): ReportSummary {
  return {
    id: row.id,
    reportNumber: row.reportNumber,
    title: row.title,
    status: row.status,
    currency: row.currency as Currency,
    totalCents: row.totalCents,
    lineItemCount: row._count.lineItems,
    submitter: { id: row.submitter.id, name: row.submitter.name },
    submittedAt: row.submittedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toDetail(row: DetailRow, canEdit: boolean): ReportDetail {
  const lineItems: LineItem[] = row.lineItems.map((item) => ({
    id: item.id,
    category: item.category,
    merchant: item.merchant,
    expenseDate: isoDate(item.expenseDate),
    amountCents: item.amountCents,
    taxCents: item.taxCents,
    description: item.description,
    details: lineItemDetailsSchema.catch({}).parse(item.details),
    receipt: item.receipt ? toReceipt(item.receipt) : null,
  }));

  return {
    ...toSummary(row),
    businessPurpose: row.businessPurpose,
    lineItems,
    unattachedReceipts: row.receipts.map(toReceipt),
    permissions: { canEdit },
  };
}
