import {
  aiFlagSchema,
  AI_VERDICT_LABELS,
  lineItemDetailsSchema,
  REPORT_STATUS_LABELS,
  reportStatusSchema,
  ocrFieldsSchema,
  receiptContentTypeSchema,
  type AiReview,
  type Currency,
  type LineItem,
  type Receipt,
  type ReportDetail,
  type ReportSummary,
  type TimelineEvent,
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
  aiReviews: {
    orderBy: { attempt: 'desc' },
    take: 1,
    select: { status: true, riskScore: true, verdict: true },
  },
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
  aiReviews: {
    orderBy: { attempt: 'desc' },
    take: 1,
    select: {
      attempt: true,
      status: true,
      riskScore: true,
      verdict: true,
      summary: true,
      flags: true,
      requestedAt: true,
      completedAt: true,
    },
  },
  approvals: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      step: true,
      decision: true,
      comment: true,
      createdAt: true,
      approver: { select: { id: true, name: true } },
    },
  },
  auditEvents: {
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: {
      id: true,
      action: true,
      after: true,
      createdAt: true,
      actor: { select: { id: true, name: true } },
    },
  },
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
    ai: row.aiReviews[0] ?? null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type AuditRow = DetailRow['auditEvents'][number];

const UNAVAILABLE_REASONS: Record<string, string> = {
  not_configured: 'the AI reviewer is not connected',
  webhook_failed: 'the AI reviewer could not be reached',
  timeout: 'the AI reviewer did not answer within 60 seconds',
};

// Plain-language timeline text, built from the server's own audit data.
function describe(event: AuditRow): { description: string; comment: string | null } {
  const after = (event.after ?? {}) as Record<string, unknown>;
  const status = reportStatusSchema.safeParse(after.status);
  const statusLabel = status.success ? REPORT_STATUS_LABELS[status.data] : 'the next step';
  const comment = typeof after.comment === 'string' ? after.comment : null;
  const step = after.step === 'FINANCE' ? 'Finance' : 'manager';

  switch (event.action) {
    case 'report.created':
      return { description: 'Created the report', comment };
    case 'report.submitted':
      return {
        description: Number(after.attempt) > 1 ? 'Resubmitted the report' : 'Submitted the report',
        comment,
      };
    case 'ai_review.requested':
      return { description: 'Sent to the AI reviewer', comment };
    case 'ai_review.completed': {
      const verdict = after.verdict as keyof typeof AI_VERDICT_LABELS;
      const flags = Number(after.flagCount) || 0;
      return {
        description: `AI review finished: ${AI_VERDICT_LABELS[verdict] ?? 'unknown'}, risk score ${String(after.riskScore)}, ${flags} ${flags === 1 ? 'flag' : 'flags'}`,
        comment,
      };
    }
    case 'ai_review.unavailable':
      return {
        description: `AI review unavailable: ${UNAVAILABLE_REASONS[String(after.reason)] ?? 'unknown error'}`,
        comment,
      };
    case 'report.routed':
      return {
        description: `Routed to ${statusLabel}${typeof after.reason === 'string' ? ` (${after.reason})` : ''}`,
        comment,
      };
    case 'report.approved':
      return {
        description:
          after.status === 'PENDING_FINANCE'
            ? `Approved at the ${step} step; Finance approval required`
            : `Approved at the ${step} step`,
        comment,
      };
    case 'report.rejected':
      return { description: `Rejected at the ${step} step`, comment };
    case 'report.returned':
      return { description: `Returned to the submitter at the ${step} step`, comment };
    case 'report.reimbursed':
      return { description: 'Marked as reimbursed', comment };
    default:
      return { description: event.action, comment };
  }
}

function toAiReview(row: DetailRow['aiReviews'][number] | undefined): AiReview | null {
  if (!row) return null;
  const flags = aiFlagSchema.array().safeParse(row.flags ?? []);
  return {
    attempt: row.attempt,
    status: row.status,
    riskScore: row.riskScore,
    verdict: row.verdict,
    summary: row.summary,
    flags: flags.success ? flags.data : [],
    requestedAt: row.requestedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

export function toDetail(row: DetailRow, permissions: ReportDetail['permissions']): ReportDetail {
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

  const timeline: TimelineEvent[] = row.auditEvents.map((event) => ({
    id: event.id,
    action: event.action,
    ...describe(event),
    actor: event.actor,
    createdAt: event.createdAt.toISOString(),
  }));

  return {
    ...toSummary(row),
    businessPurpose: row.businessPurpose,
    lineItems,
    unattachedReceipts: row.receipts.map(toReceipt),
    aiReview: toAiReview(row.aiReviews[0]),
    approvals: row.approvals.map((approval) => ({
      ...approval,
      createdAt: approval.createdAt.toISOString(),
    })),
    timeline,
    permissions,
  };
}
