import { z } from 'zod';
import { MAX_AMOUNT_CENTS } from './money.ts';
import {
  aiReviewSchema,
  aiVerdictSchema,
  approvalSchema,
  approvalStepSchema,
  timelineEventSchema,
} from './workflow.ts';

export const REPORT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'AI_REVIEW',
  'PENDING_MANAGER',
  'PENDING_FINANCE',
  'RETURNED',
  'REJECTED',
  'APPROVED',
  'REIMBURSED',
] as const;

export const reportStatusSchema = z.enum(REPORT_STATUSES);
export type ReportStatus = z.infer<typeof reportStatusSchema>;

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  AI_REVIEW: 'AI Review',
  PENDING_MANAGER: 'Pending Manager',
  PENDING_FINANCE: 'Pending Finance',
  RETURNED: 'Returned',
  REJECTED: 'Rejected',
  APPROVED: 'Approved',
  REIMBURSED: 'Reimbursed',
};

// Same categories the n8n review agent's rule check understands.
export const EXPENSE_CATEGORIES = [
  'AIRFARE',
  'LODGING',
  'MEALS',
  'GROUND_TRANSPORT',
  'CLIENT_ENTERTAINMENT',
  'OTHER',
] as const;

export const expenseCategorySchema = z.enum(EXPENSE_CATEGORIES);
export type ExpenseCategory = z.infer<typeof expenseCategorySchema>;

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  AIRFARE: 'Airfare',
  LODGING: 'Lodging',
  MEALS: 'Meals',
  GROUND_TRANSPORT: 'Ground Transport',
  CLIENT_ENTERTAINMENT: 'Client Entertainment',
  OTHER: 'Other',
};

export const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP'] as const;
export const currencySchema = z.enum(CURRENCIES);
export type Currency = z.infer<typeof currencySchema>;

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export const createReportRequestSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(120),
  businessPurpose: z.string().trim().min(1, 'Enter the business purpose').max(1000),
  currency: currencySchema.default('USD'),
});
export type CreateReportRequest = z.input<typeof createReportRequestSchema>;

export const updateReportRequestSchema = createReportRequestSchema.partial();
export type UpdateReportRequest = z.infer<typeof updateReportRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Line item details: the category-specific fields the n8n policy check reads
// ---------------------------------------------------------------------------------------------

export const TRAVEL_CLASSES = ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST'] as const;
export const MEAL_TYPES = ['BREAKFAST', 'LUNCH', 'DINNER'] as const;
export const GROUND_MODES = [
  'TAXI_RIDESHARE',
  'RENTAL_CAR',
  'PERSONAL_CAR',
  'TRAIN',
  'PARKING',
  'OTHER',
] as const;
export const RENTAL_SIZES = ['ECONOMY', 'COMPACT', 'MIDSIZE', 'FULLSIZE', 'SUV', 'LUXURY'] as const;

const engagementCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^(ENG|INT)-\d{4}$/, 'Use the format ENG-1234 or INT-1234');
const city = z.string().trim().min(1).max(80);
const attendees = z.array(z.string().trim().min(1).max(80)).max(50);

const commonDetails = {
  engagementCode: engagementCode.optional(),
  preApproved: z.boolean().optional(),
};

// Strict: a field that does not belong to the category is rejected, not silently stored.
export const lineItemDetailsSchemas = {
  AIRFARE: z.strictObject({
    ...commonDetails,
    travelClass: z.enum(TRAVEL_CLASSES).optional(),
    flightHours: z.number().min(0).max(30).optional(),
    bookedViaPortal: z.boolean().optional(),
  }),
  LODGING: z.strictObject({
    ...commonDetails,
    city: city.optional(),
    nights: z.int().min(1).max(60).optional(),
  }),
  MEALS: z.strictObject({
    ...commonDetails,
    mealType: z.enum(MEAL_TYPES).optional(),
    city: city.optional(),
    attendees: attendees.optional(),
  }),
  GROUND_TRANSPORT: z.strictObject({
    ...commonDetails,
    mode: z.enum(GROUND_MODES).optional(),
    rentalSize: z.enum(RENTAL_SIZES).optional(),
    miles: z.number().min(0).max(5000).optional(),
  }),
  CLIENT_ENTERTAINMENT: z.strictObject({
    ...commonDetails,
    clientName: z.string().trim().min(1).max(120).optional(),
    attendees: attendees.optional(),
  }),
  OTHER: z.strictObject(commonDetails),
} satisfies Record<ExpenseCategory, z.ZodType>;

// Every detail field, all optional: the shape the API returns for any category.
export const lineItemDetailsSchema = z.object({
  ...lineItemDetailsSchemas.AIRFARE.shape,
  ...lineItemDetailsSchemas.LODGING.shape,
  ...lineItemDetailsSchemas.MEALS.shape,
  ...lineItemDetailsSchemas.GROUND_TRANSPORT.shape,
  ...lineItemDetailsSchemas.CLIENT_ENTERTAINMENT.shape,
});
export type LineItemDetails = z.infer<typeof lineItemDetailsSchema>;

// ---------------------------------------------------------------------------------------------
// Line items
// ---------------------------------------------------------------------------------------------

// Today in UTC plus one day, so a receipt from "today" in any US time zone is accepted.
function isNotInFuture(isoDate: string): boolean {
  return Date.parse(isoDate) <= Date.now() + 24 * 60 * 60_000;
}

const lineItemFields = {
  merchant: z.string().trim().min(1, 'Enter the merchant').max(120),
  expenseDate: z.iso.date().refine(isNotInFuture, 'The date cannot be in the future'),
  amountCents: z.int().positive('Enter an amount above zero').max(MAX_AMOUNT_CENTS),
  taxCents: z.int().min(0).max(MAX_AMOUNT_CENTS).nullable().default(null),
  description: z.string().trim().max(500).nullable().default(null),
  receiptId: z.uuid().nullable().default(null),
};

const d = lineItemDetailsSchemas;

export const lineItemInputSchema = z
  .discriminatedUnion('category', [
    z.object({ category: z.literal('AIRFARE'), ...lineItemFields, details: d.AIRFARE.default({}) }),
    z.object({ category: z.literal('LODGING'), ...lineItemFields, details: d.LODGING.default({}) }),
    z.object({ category: z.literal('MEALS'), ...lineItemFields, details: d.MEALS.default({}) }),
    z.object({
      category: z.literal('GROUND_TRANSPORT'),
      ...lineItemFields,
      details: d.GROUND_TRANSPORT.default({}),
    }),
    z.object({
      category: z.literal('CLIENT_ENTERTAINMENT'),
      ...lineItemFields,
      details: d.CLIENT_ENTERTAINMENT.default({}),
    }),
    z.object({ category: z.literal('OTHER'), ...lineItemFields, details: d.OTHER.default({}) }),
  ])
  .refine((item) => item.taxCents === null || item.taxCents <= item.amountCents, {
    message: 'Tax cannot be more than the amount',
    path: ['taxCents'],
  });
export type LineItemInput = z.input<typeof lineItemInputSchema>;
export type LineItemData = z.output<typeof lineItemInputSchema>;

// ---------------------------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------------------------

export const RECEIPT_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const receiptContentTypeSchema = z.enum(RECEIPT_CONTENT_TYPES);
export type ReceiptContentType = z.infer<typeof receiptContentTypeSchema>;
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

export const receiptUploadRequestSchema = z.object({
  contentType: receiptContentTypeSchema,
  sizeBytes: z.int().positive().max(MAX_RECEIPT_BYTES, 'Receipts can be at most 10 MB'),
});
export type ReceiptUploadRequest = z.infer<typeof receiptUploadRequestSchema>;

export const receiptUploadResponseSchema = z.object({
  uploadUrl: z.url(),
  blobPath: z.string(),
  expiresAt: z.iso.datetime(),
  // Headers the browser must send with its PUT to the upload URL.
  headers: z.record(z.string(), z.string()),
});
export type ReceiptUploadResponse = z.infer<typeof receiptUploadResponseSchema>;

export const confirmReceiptRequestSchema = z.object({
  blobPath: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/),
  fileName: z.string().trim().min(1).max(200),
});
export type ConfirmReceiptRequest = z.infer<typeof confirmReceiptRequestSchema>;

// What OCR read from the receipt. Untrusted: only ever used to prefill fields the user confirms.
export const ocrFieldsSchema = z.object({
  merchant: z.string().nullable(),
  // The merchant's city from the receipt address. Absent on receipts read before Dec 8, 2026.
  city: z.string().nullable().default(null),
  date: z.iso.date().nullable(),
  totalCents: z.int().nullable(),
  taxCents: z.int().nullable(),
  currency: z.string().nullable(),
  // 0 to 1, from Document Intelligence.
  confidence: z.number().min(0).max(1).nullable(),
});
export type OcrFields = z.infer<typeof ocrFieldsSchema>;

export const receiptSchema = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: receiptContentTypeSchema,
  sizeBytes: z.int(),
  lineItemId: z.uuid().nullable(),
  ocr: ocrFieldsSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const receiptUrlResponseSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

export const lineItemSchema = z.object({
  id: z.uuid(),
  category: expenseCategorySchema,
  merchant: z.string(),
  expenseDate: z.iso.date(),
  amountCents: z.int(),
  taxCents: z.int().nullable(),
  description: z.string().nullable(),
  details: lineItemDetailsSchema,
  receipt: receiptSchema.nullable(),
});
export type LineItem = z.infer<typeof lineItemSchema>;

export const reportSummarySchema = z.object({
  id: z.uuid(),
  reportNumber: z.int(),
  title: z.string(),
  status: reportStatusSchema,
  currency: currencySchema,
  totalCents: z.int(),
  lineItemCount: z.int(),
  submitter: z.object({ id: z.uuid(), name: z.string() }),
  // Latest AI review at a glance, for queues.
  ai: z
    .object({
      status: z.enum(['PENDING', 'COMPLETED', 'UNAVAILABLE']),
      riskScore: z.int().nullable(),
      verdict: aiVerdictSchema.nullable(),
    })
    .nullable(),
  submittedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ReportSummary = z.infer<typeof reportSummarySchema>;

export const reportListResponseSchema = z.object({ reports: z.array(reportSummarySchema) });

export const reportDetailSchema = reportSummarySchema.extend({
  businessPurpose: z.string(),
  lineItems: z.array(lineItemSchema),
  // Receipts uploaded to the report but not attached to a line item yet.
  unattachedReceipts: z.array(receiptSchema),
  // Latest AI review attempt; null until the report is first submitted.
  aiReview: aiReviewSchema.nullable(),
  approvals: z.array(approvalSchema),
  timeline: z.array(timelineEventSchema),
  // Computed by the server for the UI; the server enforces the same rules on every request.
  permissions: z.object({
    canEdit: z.boolean(),
    canSubmit: z.boolean(),
    // The approval step the viewer may decide right now, if any.
    decisionStep: approvalStepSchema.nullable(),
    canReimburse: z.boolean(),
  }),
});
export type ReportDetail = z.infer<typeof reportDetailSchema>;

export const formatReportNumber = (n: number) => `ER-${String(n).padStart(5, '0')}`;
