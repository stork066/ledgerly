import { Router } from 'express';
import { z } from 'zod';
import {
  EXPENSE_CATEGORY_LABELS,
  formatReportNumber,
  lineItemDetailsSchema,
  REPORT_STATUS_LABELS,
  reportStatusSchema,
} from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import { toCsv } from '../exports/csv.ts';

const EXPORTABLE = ['PENDING_FINANCE', 'APPROVED', 'REIMBURSED'] as const;

const querySchema = z.object({
  status: reportStatusSchema
    .refine((status) => (EXPORTABLE as readonly string[]).includes(status))
    .optional(),
});

const money = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2));
const date = (value: Date | null) => value?.toISOString().slice(0, 10) ?? '';

// Mounted behind authenticate + requireRole('Finance'). One row per line item.
export function exportRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/reports.csv', async (req, res) => {
    const { status } = querySchema.parse(req.query);
    const reports = await prisma.expenseReport.findMany({
      where: { status: status ? status : { in: [...EXPORTABLE] } },
      orderBy: { reportNumber: 'asc' },
      take: 5000,
      select: {
        reportNumber: true,
        title: true,
        status: true,
        currency: true,
        submittedAt: true,
        reimbursedAt: true,
        submitter: { select: { name: true, email: true, department: true } },
        aiReviews: {
          orderBy: { attempt: 'desc' },
          take: 1,
          select: { riskScore: true, verdict: true },
        },
        lineItems: {
          orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }],
          select: {
            expenseDate: true,
            category: true,
            merchant: true,
            amountCents: true,
            taxCents: true,
            description: true,
            details: true,
          },
        },
      },
    });

    const rows = reports.flatMap((report) =>
      report.lineItems.map((item) => {
        const details = lineItemDetailsSchema.catch({}).parse(item.details);
        const ai = report.aiReviews[0];
        return [
          formatReportNumber(report.reportNumber),
          report.title,
          REPORT_STATUS_LABELS[report.status],
          report.submitter.name,
          report.submitter.email,
          report.submitter.department,
          date(report.submittedAt),
          date(report.reimbursedAt),
          date(item.expenseDate),
          EXPENSE_CATEGORY_LABELS[item.category],
          item.merchant,
          item.description,
          details.engagementCode,
          report.currency,
          money(item.amountCents),
          money(item.taxCents),
          ai?.riskScore ?? '',
          ai?.verdict ?? '',
        ];
      }),
    );

    const csv = toCsv(
      [
        'Report',
        'Title',
        'Status',
        'Submitter',
        'Email',
        'Department',
        'Submitted',
        'Reimbursed',
        'Expense date',
        'Category',
        'Merchant',
        'Description',
        'Engagement code',
        'Currency',
        'Amount',
        'Tax',
        'AI risk score',
        'AI verdict',
      ],
      rows,
    );
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ledgerly-expenses-${stamp}.csv"`);
    // BOM so Excel opens UTF-8 names correctly.
    res.send(`\uFEFF${csv}`);
  });

  return router;
}
