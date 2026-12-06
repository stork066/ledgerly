import { z } from 'zod';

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
