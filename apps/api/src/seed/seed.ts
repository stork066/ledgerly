import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Logger } from 'pino';
import type { AiFlag, ReportStatus } from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { ReceiptStorage } from '../receipts/storage.ts';
import { canReimburse, decisionStepFor } from '../reports/access.ts';
import { routeAfterAiReview, statusAfterApproval } from '../workflow/routing.ts';
import { loadPolicy } from '../workflow/service.ts';
import { PEOPLE, REPORTS, type Person, type SeedReport } from './data.ts';

const RECEIPTS_DIR = new URL('../../seed/receipts/', import.meta.url);
const DECISION_ACTIONS = {
  APPROVED: 'report.approved',
  REJECTED: 'report.rejected',
  RETURNED: 'report.returned',
} as const;

export interface SeedResult {
  reportsCreated: number;
  accounts: { name: string; email: string; roles: string[] }[];
}

// Creates or refreshes the five demo accounts (always resetting their password). Reports are
// created only the first time: the audit log is append-only, so seeded history is never rewritten.
// refreshDemo adds new copies of the reports the live demo uses up (after a rehearsal).
export async function seedDemo(deps: {
  prisma: PrismaClient;
  storage: ReceiptStorage | null;
  passwordHash: string;
  logger: Logger;
  refreshDemo?: boolean;
}): Promise<SeedResult> {
  const { prisma, storage, passwordHash, logger } = deps;
  const ids = {} as Record<Person, string>;

  for (const [key, person] of Object.entries(PEOPLE) as [Person, (typeof PEOPLE)[Person]][]) {
    const user = await prisma.user.upsert({
      where: { email: person.email },
      create: {
        email: person.email,
        name: person.name,
        passwordHash,
        department: person.department,
        roles: person.roles,
      },
      update: {
        name: person.name,
        passwordHash,
        department: person.department,
        roles: person.roles,
        failedLoginCount: 0,
        lockedUntil: null,
      },
      select: { id: true },
    });
    ids[key] = user.id;
  }
  for (const [key, person] of Object.entries(PEOPLE) as [Person, (typeof PEOPLE)[Person]][]) {
    await prisma.user.update({
      where: { id: ids[key] },
      data: { managerId: person.manager ? ids[person.manager] : null },
    });
  }
  const accounts = Object.values(PEOPLE).map(({ name, email, roles }) => ({ name, email, roles }));

  const existing = await prisma.expenseReport.count({
    where: { submitterId: { in: Object.values(ids) } },
  });
  const reports =
    existing === 0 ? REPORTS : deps.refreshDemo ? REPORTS.filter((r) => r.demoPath) : [];
  if (reports.length === 0) {
    logger.info({ existing }, 'demo reports already exist; only accounts were refreshed');
    return { reportsCreated: 0, accounts };
  }
  if (!storage)
    logger.warn('no receipt storage configured; seeding reports without receipt images');

  const policy = await loadPolicy(prisma);
  for (const report of reports) {
    await prisma.$transaction((tx) => createReport(tx, report, ids, storage, policy), {
      timeout: 30_000,
    });
  }
  return { reportsCreated: reports.length, accounts };
}

async function createReport(
  tx: Prisma.TransactionClient,
  def: SeedReport,
  ids: Record<Person, string>,
  storage: ReceiptStorage | null,
  policy: Awaited<ReturnType<typeof loadPolicy>>,
): Promise<void> {
  const submitterId = ids[def.by];
  const managerId = PEOPLE[def.by].manager ? ids[PEOPLE[def.by].manager as Person] : null;
  const totalCents = def.items.reduce((sum, item) => sum + item.amountCents, 0);
  let at = new Date(def.createdAt);
  const later = (ms: number) => (at = new Date(at.getTime() + ms));

  const report = await tx.expenseReport.create({
    data: {
      submitterId,
      title: def.title,
      businessPurpose: def.purpose,
      totalCents,
      createdAt: at,
    },
    select: { id: true },
  });
  const reportId = report.id;
  const audit = (
    action: string,
    actorId: string | null,
    after: Prisma.InputJsonValue,
    before?: Prisma.InputJsonValue,
  ) =>
    tx.auditEvent.create({
      data: { reportId, actorId, action, before, after, createdAt: at, correlationId: 'seed' },
    });
  await audit('report.created', submitterId, { title: def.title, status: 'DRAFT' });

  const lineItemIds: string[] = [];
  for (const item of def.items) {
    const created = await tx.lineItem.create({
      data: {
        reportId,
        category: item.category,
        merchant: item.merchant,
        expenseDate: new Date(item.date),
        amountCents: item.amountCents,
        taxCents: item.taxCents ?? null,
        description: item.description ?? null,
        details: (item.details ?? {}) as Prisma.InputJsonValue,
        createdAt: at,
      },
      select: { id: true },
    });
    lineItemIds.push(created.id);
    if (item.receipt && storage) {
      const bytes = await readFile(new URL(`${item.receipt}.png`, RECEIPTS_DIR));
      const blobPath = `${reportId}/${randomUUID()}`;
      await storage.upload(blobPath, bytes, 'image/png');
      await tx.receipt.create({
        data: {
          reportId,
          lineItemId: created.id,
          blobPath,
          fileName: `${item.receipt}.png`,
          contentType: 'image/png',
          sizeBytes: bytes.length,
          ocrJson: {
            model: 'prebuilt-receipt',
            seeded: true,
            fields: {
              merchant: item.merchant,
              date: item.date,
              totalCents: item.amountCents,
              taxCents: item.taxCents ?? null,
              currency: 'USD',
              confidence: 0.97,
            },
          },
          ocrConfidence: 0.97,
          createdAt: at,
        },
      });
    }
  }

  let status: ReportStatus = 'DRAFT';
  let attempt = 0;
  let submittedAt: Date | null = null;
  let reimbursedAt: Date | null = null;
  const ownership = () => ({ submitterId, submitterManagerId: managerId, status });

  for (const event of def.history) {
    if (event.type === 'submit') {
      at = new Date(event.at);
      attempt += 1;
      submittedAt = at;
      await audit(
        'report.submitted',
        submitterId,
        { status: 'SUBMITTED', attempt, totalCents },
        { status },
      );
      later(1_000);
      await audit('ai_review.requested', null, { attempt, status: 'AI_REVIEW' });
      status = 'AI_REVIEW';
    } else if (event.type === 'ai' || event.type === 'ai_unavailable') {
      const requestedAt = at;
      later(event.type === 'ai' ? 35_000 : 60_000);
      let route;
      if (event.type === 'ai') {
        const flags: AiFlag[] = event.flags.map((flag) => ({
          lineItemId: flag.item === null ? null : (lineItemIds[flag.item] ?? null),
          code: flag.code,
          severity: flag.severity,
          reason: flag.reason,
        }));
        await tx.aIReview.create({
          data: {
            reportId,
            attempt,
            status: 'COMPLETED',
            riskScore: event.riskScore,
            verdict: event.verdict,
            summary: event.summary,
            flags,
            rawPayload: { seeded: true },
            requestedAt,
            completedAt: at,
          },
        });
        await audit('ai_review.completed', null, {
          attempt,
          riskScore: event.riskScore,
          verdict: event.verdict,
          flagCount: flags.length,
        });
        route = routeAfterAiReview(
          totalCents,
          { status: 'COMPLETED', riskScore: event.riskScore, verdict: event.verdict, flags },
          policy,
        );
      } else {
        await tx.aIReview.create({
          data: {
            reportId,
            attempt,
            status: 'UNAVAILABLE',
            error: 'timeout',
            requestedAt,
            completedAt: at,
          },
        });
        await audit('ai_review.unavailable', null, { attempt, reason: 'timeout' });
        route = routeAfterAiReview(totalCents, { status: 'UNAVAILABLE' }, policy);
      }
      await audit(
        'report.routed',
        null,
        { status: route.status, reason: route.reason },
        { status },
      );
      status = route.status;
    } else if (event.type === 'decide') {
      later(event.afterHours * 3_600_000);
      const approverId = ids[event.by];
      const step = decisionStepFor({ id: approverId, roles: PEOPLE[event.by].roles }, ownership());
      if (!step) throw new Error(`Seed data error: ${event.by} cannot decide "${def.title}"`);
      const next: ReportStatus =
        event.decision === 'APPROVED'
          ? statusAfterApproval(step, totalCents, policy)
          : event.decision;
      const comment = event.comment ?? null;
      await tx.approval.create({
        data: { reportId, step, approverId, decision: event.decision, comment, createdAt: at },
      });
      await audit(
        DECISION_ACTIONS[event.decision],
        approverId,
        { status: next, step, comment },
        { status },
      );
      status = next;
    } else {
      later(event.afterHours * 3_600_000);
      const actorId = ids[event.by];
      if (!canReimburse({ id: actorId, roles: PEOPLE[event.by].roles }, ownership())) {
        throw new Error(`Seed data error: ${event.by} cannot reimburse "${def.title}"`);
      }
      reimbursedAt = at;
      await audit('report.reimbursed', actorId, { status: 'REIMBURSED' }, { status });
      status = 'REIMBURSED';
    }
  }

  await tx.expenseReport.update({
    where: { id: reportId },
    data: { status, submittedAt, reimbursedAt, updatedAt: at },
  });
}
