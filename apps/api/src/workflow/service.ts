import type { Logger } from 'pino';
import {
  formatReportNumber,
  lineItemDetailsSchema,
  ocrFieldsSchema,
  type ApprovalStep,
  type OcrFields,
  type ReportStatus,
} from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import { forbidden, HttpError, notFound } from '../errors.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { ReceiptStorage } from '../receipts/storage.ts';
import {
  canReadReport,
  canReimburse,
  decisionStepFor,
  EDITABLE_STATUSES,
  type Viewer,
} from '../reports/access.ts';
import { lockReport } from '../reports/lock.ts';
import { clampReview, type AiCallback, type AiReviewer } from './aiReview.ts';
import type { Notifier } from './notify.ts';
import {
  routeAfterAiReview,
  statusAfterApproval,
  type AiOutcome,
  type RoutingPolicy,
} from './routing.ts';

export const AI_REQUEST_TIMEOUT_MS = 10_000;
const RECEIPT_LINK_TTL_MS = 15 * 60_000;

export type UnavailableReason = 'not_configured' | 'webhook_failed' | 'timeout';
export type Decision = 'APPROVE' | 'REJECT' | 'RETURN';

export interface WorkflowDeps {
  prisma: PrismaClient;
  // Null when n8n is not configured: every submission goes to the manager as "AI unavailable".
  reviewer: AiReviewer | null;
  receipts: ReceiptStorage | null;
  notifier: Notifier;
  logger: Logger;
  now: () => Date;
  // No callback within this time: the review is marked unavailable. 60 s by contract.
  reviewTimeoutMs: number;
}

type Tx = Prisma.TransactionClient;

const reportLocked = () =>
  new HttpError(409, 'report_locked', 'This report can no longer be changed');
const notPending = () =>
  new HttpError(409, 'not_pending', 'This report is not waiting for that action');

const DECISION_RESULT = {
  APPROVE: { decision: 'APPROVED', action: 'report.approved' },
  REJECT: { decision: 'REJECTED', action: 'report.rejected' },
  RETURN: { decision: 'RETURNED', action: 'report.returned' },
} as const;

export async function loadPolicy(db: PrismaClient | Tx): Promise<RoutingPolicy> {
  return db.policySettings.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
    select: {
      autoApproveThresholdCents: true,
      autoApproveMaxRiskScore: true,
      financeThresholdCents: true,
    },
  });
}

export function createWorkflow(deps: WorkflowDeps) {
  const { prisma, reviewer, receipts, notifier, logger, now } = deps;

  // Background work (the n8n request, emails) is tracked so tests and shutdown can wait for it.
  const inFlight = new Set<Promise<unknown>>();
  function background(task: Promise<unknown>): void {
    const tracked = task
      .catch((err: unknown) => logger.error({ err }, 'background workflow task failed'))
      .finally(() => inFlight.delete(tracked));
    inFlight.add(tracked);
  }

  function audit(
    tx: Tx,
    event: {
      reportId: string;
      actorId: string | null;
      action: string;
      before?: Prisma.InputJsonValue;
      after?: Prisma.InputJsonValue;
      correlationId: string | null;
    },
  ) {
    return tx.auditEvent.create({ data: event });
  }

  // What n8n receives. Receipt links are read-only and expire in 15 minutes.
  async function buildPayload(reportId: string, attempt: number) {
    const report = await prisma.expenseReport.findUniqueOrThrow({
      where: { id: reportId },
      select: {
        reportNumber: true,
        title: true,
        businessPurpose: true,
        currency: true,
        totalCents: true,
        submittedAt: true,
        submitter: {
          select: {
            id: true,
            name: true,
            department: true,
            manager: { select: { id: true, name: true } },
          },
        },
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
            receipt: {
              select: { blobPath: true, contentType: true, ocrJson: true, contentSha256: true },
            },
          },
        },
      },
    });
    const rules = await prisma.policyRule.findMany({
      select: { category: true, perItemLimitCents: true },
    });
    const linkExpiry = new Date(now().getTime() + RECEIPT_LINK_TTL_MS);

    const lineItems = await Promise.all(
      report.lineItems.map(async (item) => {
        const receipt = item.receipt;
        const ocr = ocrFieldsSchema.safeParse(
          (receipt?.ocrJson as { fields?: unknown } | null)?.fields,
        );
        return {
          id: item.id,
          category: item.category,
          merchant: item.merchant,
          date: item.expenseDate.toISOString().slice(0, 10),
          amountCents: item.amountCents,
          taxCents: item.taxCents,
          description: item.description,
          details: lineItemDetailsSchema.catch({}).parse(item.details),
          receipt: receipt
            ? {
                contentType: receipt.contentType,
                url: receipts
                  ? await receipts.readUrl(receipt.blobPath, receipt.contentType, linkExpiry)
                  : null,
                ocr: ocr.success ? ocr.data : null,
                duplicateOf: await duplicateReceipts(
                  prisma,
                  reportId,
                  receipt.contentSha256,
                  ocr.success ? ocr.data : null,
                ),
              }
            : null,
        };
      }),
    );

    return {
      reportId,
      attempt,
      reportNumber: formatReportNumber(report.reportNumber),
      title: report.title,
      businessPurpose: report.businessPurpose,
      currency: report.currency,
      totalCents: report.totalCents,
      submittedAt: report.submittedAt?.toISOString() ?? null,
      submitter: report.submitter,
      lineItems,
      policy: {
        categoryLimitsCents: Object.fromEntries(
          rules
            .filter((rule) => rule.perItemLimitCents !== null)
            .map((rule) => [rule.category, rule.perItemLimitCents]),
        ),
      },
    };
  }

  // Ends a PENDING review, either with the AI's result or as unavailable, and routes the report.
  // Idempotent: a second callback, or a callback after the timeout, changes nothing.
  async function finishReview(
    reportId: string,
    attempt: number,
    outcome: { callback: AiCallback; raw: unknown } | { unavailable: UnavailableReason },
    correlationId: string | null,
  ): Promise<boolean> {
    const routed = await prisma.$transaction(async (tx) => {
      const report = await lockReport(tx, reportId);
      if (!report || (report.status !== 'SUBMITTED' && report.status !== 'AI_REVIEW')) return null;
      const review = await tx.aIReview.findUnique({
        where: { reportId_attempt: { reportId, attempt } },
        select: { id: true, status: true },
      });
      if (!review || review.status !== 'PENDING') return null;

      let ai: AiOutcome;
      if ('callback' in outcome) {
        const lineItems = await tx.lineItem.findMany({ where: { reportId }, select: { id: true } });
        const clamped = clampReview(outcome.callback, new Set(lineItems.map((item) => item.id)));
        ai = { status: 'COMPLETED', ...clamped };
        await tx.aIReview.update({
          where: { id: review.id },
          data: {
            status: 'COMPLETED',
            riskScore: clamped.riskScore,
            verdict: clamped.verdict,
            summary: clamped.summary,
            flags: clamped.flags,
            rawPayload: outcome.raw as Prisma.InputJsonValue,
            completedAt: now(),
          },
        });
        await audit(tx, {
          reportId,
          actorId: null,
          action: 'ai_review.completed',
          after: {
            attempt,
            riskScore: clamped.riskScore,
            verdict: clamped.verdict,
            flagCount: clamped.flags.length,
          },
          correlationId,
        });
      } else {
        ai = { status: 'UNAVAILABLE' };
        await tx.aIReview.update({
          where: { id: review.id },
          data: { status: 'UNAVAILABLE', error: outcome.unavailable, completedAt: now() },
        });
        await audit(tx, {
          reportId,
          actorId: null,
          action: 'ai_review.unavailable',
          after: { attempt, reason: outcome.unavailable },
          correlationId,
        });
      }

      const decision = routeAfterAiReview(report.totalCents, ai, await loadPolicy(tx));
      await tx.expenseReport.update({ where: { id: reportId }, data: { status: decision.status } });
      await audit(tx, {
        reportId,
        actorId: null,
        action: 'report.routed',
        before: { status: report.status },
        after: { status: decision.status, reason: decision.reason },
        correlationId,
      });
      return decision.status;
    });

    if (!routed) return false;
    logger.info({ reportId, attempt, status: routed }, 'report routed after AI review');
    background(notifier.statusChanged(reportId, routed));
    return true;
  }

  async function dispatch(reportId: string, attempt: number, correlationId: string) {
    if (!reviewer) {
      await finishReview(reportId, attempt, { unavailable: 'not_configured' }, correlationId);
      return;
    }
    try {
      const body = JSON.stringify(await buildPayload(reportId, attempt));
      await reviewer.send(body, AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS));
    } catch (err) {
      logger.warn({ err, reportId, attempt }, 'AI review request failed; routing to the manager');
      await finishReview(reportId, attempt, { unavailable: 'webhook_failed' }, correlationId);
      return;
    }
    await prisma.$transaction(async (tx) => {
      // The callback may already have arrived and routed the report; then there is nothing to do.
      const moved = await tx.expenseReport.updateMany({
        where: { id: reportId, status: 'SUBMITTED' },
        data: { status: 'AI_REVIEW' },
      });
      if (moved.count === 1) {
        await audit(tx, {
          reportId,
          actorId: null,
          action: 'ai_review.requested',
          after: { attempt, status: 'AI_REVIEW' },
          correlationId,
        });
      }
    });
  }

  return {
    // Locks the report, starts a new AI review attempt, and sends it to n8n in the background.
    async submit(viewer: Viewer, reportId: string, correlationId: string): Promise<void> {
      const attempt = await prisma.$transaction(async (tx) => {
        const report = await lockReport(tx, reportId);
        if (!report) throw notFound();
        if (report.submitterId !== viewer.id) {
          throw canReadReport(viewer, report) ? forbidden() : notFound();
        }
        if (!EDITABLE_STATUSES.includes(report.status)) throw reportLocked();
        if ((await tx.lineItem.count({ where: { reportId } })) === 0) {
          throw new HttpError(400, 'report_empty', 'Add at least one expense before submitting');
        }

        const last = await tx.aIReview.aggregate({ where: { reportId }, _max: { attempt: true } });
        const attempt = (last._max.attempt ?? 0) + 1;
        await tx.expenseReport.update({
          where: { id: reportId },
          data: { status: 'SUBMITTED', submittedAt: now() },
        });
        await tx.aIReview.create({ data: { reportId, attempt, requestedAt: now() } });
        await audit(tx, {
          reportId,
          actorId: viewer.id,
          action: 'report.submitted',
          before: { status: report.status },
          after: { status: 'SUBMITTED', attempt, totalCents: report.totalCents },
          correlationId,
        });
        return attempt;
      });
      background(dispatch(reportId, attempt, correlationId));
    },

    // The signed n8n callback. Returns false when it was a duplicate or arrived too late.
    completeReview(callback: AiCallback, raw: unknown, correlationId: string): Promise<boolean> {
      return finishReview(callback.reportId, callback.attempt, { callback, raw }, correlationId);
    },

    // Marks reviews with no callback after the timeout as unavailable. Run on an interval.
    async expireOverdue(): Promise<number> {
      const cutoff = new Date(now().getTime() - deps.reviewTimeoutMs);
      const stale = await prisma.aIReview.findMany({
        where: { status: 'PENDING', requestedAt: { lt: cutoff } },
        select: { reportId: true, attempt: true },
        take: 50,
      });
      let expired = 0;
      for (const { reportId, attempt } of stale) {
        if (await finishReview(reportId, attempt, { unavailable: 'timeout' }, null)) {
          logger.warn(
            { reportId, attempt },
            'no AI review callback in time; routed to the manager',
          );
          expired += 1;
        }
      }
      return expired;
    },

    async decide(
      viewer: Viewer,
      reportId: string,
      input: { decision: Decision; comment: string },
      correlationId: string,
    ): Promise<void> {
      const result = await prisma.$transaction(async (tx) => {
        const report = await lockReport(tx, reportId);
        if (!report || !canReadReport(viewer, report)) throw notFound();
        if (report.status !== 'PENDING_MANAGER' && report.status !== 'PENDING_FINANCE') {
          throw notPending();
        }
        if (report.submitterId === viewer.id) {
          throw forbidden('You cannot approve, reject or return your own report');
        }
        const step: ApprovalStep | null = decisionStepFor(viewer, report);
        if (!step) throw forbidden();

        const next: ReportStatus =
          input.decision === 'APPROVE'
            ? statusAfterApproval(step, report.totalCents, await loadPolicy(tx))
            : input.decision === 'REJECT'
              ? 'REJECTED'
              : 'RETURNED';
        const { decision, action } = DECISION_RESULT[input.decision];
        const comment = input.comment || null;

        await tx.approval.create({
          data: { reportId, step, approverId: viewer.id, decision, comment },
        });
        await tx.expenseReport.update({ where: { id: reportId }, data: { status: next } });
        await audit(tx, {
          reportId,
          actorId: viewer.id,
          action,
          before: { status: report.status },
          after: { status: next, step, comment },
          correlationId,
        });
        return next;
      });
      background(notifier.statusChanged(reportId, result));
    },

    async reimburse(viewer: Viewer, reportId: string, correlationId: string): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const report = await lockReport(tx, reportId);
        if (!report || !canReadReport(viewer, report)) throw notFound();
        if (report.status !== 'APPROVED') throw notPending();
        if (!canReimburse(viewer, report)) throw forbidden();
        await tx.expenseReport.update({
          where: { id: reportId },
          data: { status: 'REIMBURSED', reimbursedAt: now() },
        });
        await audit(tx, {
          reportId,
          actorId: viewer.id,
          action: 'report.reimbursed',
          before: { status: 'APPROVED' },
          after: { status: 'REIMBURSED' },
          correlationId,
        });
      });
      background(notifier.statusChanged(reportId, 'REIMBURSED'));
    },

    // Waits for background work (tests, graceful shutdown).
    async settle(): Promise<void> {
      while (inFlight.size > 0) await Promise.all(inFlight);
    },
  };
}

export type Workflow = ReturnType<typeof createWorkflow>;

// Report numbers of other reports with the same receipt file, or a receipt with the same merchant,
// date and total (a re-photographed copy). Sent to n8n, which flags them.
async function duplicateReceipts(
  prisma: PrismaClient,
  reportId: string,
  contentSha256: string | null,
  ocr: OcrFields | null,
): Promise<string[]> {
  const matches: Prisma.ReceiptWhereInput[] = [];
  if (contentSha256) matches.push({ contentSha256 });
  if (ocr?.merchant && ocr.date && ocr.totalCents) {
    matches.push({
      AND: [
        { ocrJson: { path: ['fields', 'merchant'], equals: ocr.merchant } },
        { ocrJson: { path: ['fields', 'date'], equals: ocr.date } },
        { ocrJson: { path: ['fields', 'totalCents'], equals: ocr.totalCents } },
      ],
    });
  }
  if (matches.length === 0) return [];
  const rows = await prisma.receipt.findMany({
    where: { reportId: { not: reportId }, OR: matches },
    select: { report: { select: { reportNumber: true } } },
    orderBy: { createdAt: 'asc' },
    take: 10,
  });
  return [...new Set(rows.map((r) => formatReportNumber(r.report.reportNumber)))].slice(0, 5);
}
