import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Logger } from 'pino';
import type { ReportStatus } from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { ReceiptStorage } from '../receipts/storage.ts';
import type { Workflow } from '../workflow/service.ts';
import { PEOPLE, REPORTS, type Person, type SeedReport } from './data.ts';

const RECEIPTS_DIR = new URL('../../seed/receipts/', import.meta.url);
const IN_REVIEW: ReportStatus[] = ['SUBMITTED', 'AI_REVIEW'];

export interface SeedResult {
  reportsDeleted: number;
  reports: { title: string; expected: string; status: ReportStatus; verdict: string | null }[];
  accounts: { name: string; email: string; roles: string[] }[];
}

// Creates or refreshes the five demo accounts (always resetting their password), then submits
// the six demo reports through the real workflow, one at a time, so n8n reviews each one.
// Reports are only created when the demo accounts have none; `reset` deletes theirs first, and
// `clear` deletes them without submitting new ones (for a demo run on real teammates' reports).
export async function seedDemo(deps: {
  prisma: PrismaClient;
  storage: ReceiptStorage | null;
  workflow: Workflow;
  passwordHash: string;
  logger: Logger;
  reset?: boolean;
  clear?: boolean;
  // How long to wait for each AI review before moving on.
  reviewWaitMs: number;
}): Promise<SeedResult> {
  const { prisma, storage, workflow, passwordHash, logger } = deps;
  const ids = await upsertPeople(prisma, passwordHash);
  const accounts = Object.values(PEOPLE).map(({ name, email, roles }) => ({ name, email, roles }));
  const reportsDeleted = deps.reset || deps.clear ? await deleteDemoReports(prisma, ids) : 0;
  if (deps.clear) return { reportsDeleted, reports: [], accounts };

  const existing = await prisma.expenseReport.count({
    where: { submitterId: { in: Object.values(ids) } },
  });
  if (existing > 0) {
    logger.info({ existing }, 'demo reports already exist; only accounts were refreshed');
    return { reportsDeleted, reports: [], accounts };
  }
  if (!storage)
    logger.warn('no receipt storage configured; seeding reports without receipt images');

  const reports: SeedResult['reports'] = [];
  for (const def of REPORTS) {
    const submitterId = ids[def.by];
    const reportId = await prisma.$transaction((tx) => createDraft(tx, def, submitterId, storage), {
      timeout: 30_000,
    });
    await workflow.submit({ id: submitterId, roles: PEOPLE[def.by].roles }, reportId, 'seed');
    await workflow.settle();
    const done = await waitForReview(prisma, workflow, reportId, deps.reviewWaitMs);
    reports.push({ title: def.title, expected: def.expected, ...done });
  }
  return { reportsDeleted, reports, accounts };
}

async function upsertPeople(
  prisma: PrismaClient,
  passwordHash: string,
): Promise<Record<Person, string>> {
  const ids = {} as Record<Person, string>;
  const people = Object.entries(PEOPLE) as [Person, (typeof PEOPLE)[Person]][];
  for (const [key, person] of people) {
    const profile = { name: person.name, department: person.department, roles: person.roles };
    const user = await prisma.user.upsert({
      where: { email: person.email },
      create: { email: person.email, passwordHash, ...profile },
      update: { passwordHash, ...profile, failedLoginCount: 0, lockedUntil: null },
      select: { id: true },
    });
    ids[key] = user.id;
  }
  for (const [key, person] of people) {
    await prisma.user.update({
      where: { id: ids[key] },
      data: { managerId: person.manager ? ids[person.manager] : null },
    });
  }
  return ids;
}

// The audit log is append-only. This lifts that rule inside one transaction, only for reports
// owned by the demo accounts, and records the reset itself in the audit log.
async function deleteDemoReports(
  prisma: PrismaClient,
  ids: Record<Person, string>,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.expenseReport.findMany({
      where: { submitterId: { in: Object.values(ids) } },
      select: { id: true },
    });
    const reportIds = rows.map((r) => r.id);
    if (reportIds.length > 0) {
      await tx.$executeRaw`ALTER TABLE "AuditEvent" DISABLE TRIGGER "AuditEvent_append_only"`;
      await tx.auditEvent.deleteMany({ where: { reportId: { in: reportIds } } });
      await tx.$executeRaw`ALTER TABLE "AuditEvent" ENABLE TRIGGER "AuditEvent_append_only"`;
      await tx.expenseReport.deleteMany({ where: { id: { in: reportIds } } });
    }
    await tx.auditEvent.create({
      data: {
        reportId: null,
        actorId: null,
        action: 'demo.reset',
        after: {
          reportsDeleted: reportIds.length,
          accounts: Object.values(PEOPLE).map((p) => p.email),
        },
        correlationId: 'seed',
      },
    });
    return reportIds.length;
  });
}

async function createDraft(
  tx: Prisma.TransactionClient,
  def: SeedReport,
  submitterId: string,
  storage: ReceiptStorage | null,
): Promise<string> {
  const totalCents = def.items.reduce((sum, item) => sum + item.amountCents, 0);
  const report = await tx.expenseReport.create({
    data: { submitterId, title: def.title, businessPurpose: def.purpose, totalCents },
    select: { id: true },
  });
  await tx.auditEvent.create({
    data: {
      reportId: report.id,
      actorId: submitterId,
      action: 'report.created',
      after: { title: def.title, status: 'DRAFT' },
      correlationId: 'seed',
    },
  });

  for (const item of def.items) {
    const lineItem = await tx.lineItem.create({
      data: {
        reportId: report.id,
        category: item.category,
        merchant: item.merchant,
        expenseDate: new Date(item.date),
        amountCents: item.amountCents,
        taxCents: item.taxCents ?? null,
        description: item.description ?? null,
        details: (item.details ?? {}) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    if (!item.receipt || !storage) continue;
    const bytes = await readFile(new URL(`${item.receipt}.png`, RECEIPTS_DIR));
    const blobPath = `${report.id}/${randomUUID()}`;
    await storage.upload(blobPath, bytes, 'image/png');
    await tx.receipt.create({
      data: {
        reportId: report.id,
        lineItemId: lineItem.id,
        blobPath,
        fileName: `${item.receipt}.png`,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        contentSha256: createHash('sha256').update(bytes).digest('hex'),
      },
    });
  }
  return report.id;
}

async function waitForReview(
  prisma: PrismaClient,
  workflow: Workflow,
  reportId: string,
  waitMs: number,
): Promise<{ status: ReportStatus; verdict: string | null }> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const report = await prisma.expenseReport.findUniqueOrThrow({
      where: { id: reportId },
      select: { status: true, aiReviews: { orderBy: { attempt: 'desc' }, take: 1 } },
    });
    const review = report.aiReviews[0];
    if (!IN_REVIEW.includes(report.status) || Date.now() > deadline) {
      return { status: report.status, verdict: review?.verdict ?? review?.status ?? null };
    }
    await workflow.expireOverdue();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
