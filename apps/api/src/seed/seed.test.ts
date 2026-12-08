import { pino } from 'pino';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiReviewer } from '../workflow/aiReview.ts';
import { createMemoryStorage, createTestWorkflow } from '../testing/fixtures.ts';
import { prisma, resetDb } from '../testing/testDb.ts';
import { PEOPLE, REPORTS } from './data.ts';
import { seedDemo } from './seed.ts';

const logger = pino({ level: 'silent' });

beforeEach(async () => {
  await resetDb();
  await prisma.policyRule.deleteMany();
  await prisma.policySettings.deleteMany();
});
afterAll(() => prisma.$disconnect());

// Answers every review like n8n would: clean for the Denver dinner, a flag for the rest.
function fakeN8n() {
  const reviewer: AiReviewer = {
    send: async (body) => {
      const payload = JSON.parse(body) as {
        reportId: string;
        attempt: number;
        title: string;
        lineItems: { id: string }[];
      };
      const clean = payload.title.startsWith('Denver');
      queueMicrotask(() => {
        void workflow.workflow.completeReview(
          {
            reportId: payload.reportId,
            attempt: payload.attempt,
            riskScore: clean ? 5 : 70,
            verdict: clean ? 'approve' : 'review',
            summary: 'Expense 1: test',
            flags: clean
              ? []
              : [
                  {
                    lineItemId: payload.lineItems[0]?.id ?? null,
                    code: 'policy',
                    severity: 'high',
                    reason: 'test',
                  },
                ],
          },
          {},
          'test',
        );
      });
    },
  };
  const workflow = createTestWorkflow({ reviewer });
  return { workflow };
}

const seed = (
  workflow: ReturnType<typeof createTestWorkflow>['workflow'],
  reset = false,
  clear = false,
) =>
  seedDemo({
    prisma,
    storage: createMemoryStorage().storage,
    workflow,
    passwordHash: 'h',
    logger,
    reset,
    clear,
    reviewWaitMs: 5_000,
  });

describe('seed', { timeout: 30_000 }, () => {
  it('submits the six test-log reports through the workflow and routes them by its rules', async () => {
    const { workflow } = fakeN8n();
    const result = await seed(workflow.workflow);
    expect(result.reports).toHaveLength(REPORTS.length);
    expect(result.accounts).toHaveLength(5);

    const reports = await prisma.expenseReport.findMany({ include: { aiReviews: true } });
    const status = Object.fromEntries(reports.map((r) => [r.title, r.status]));
    expect(status['Denver site visit dinner']).toBe('APPROVED');
    for (const title of REPORTS.map((r) => r.title).filter((t) => !t.startsWith('Denver'))) {
      expect(status[title]).toBe('PENDING_MANAGER');
    }
    expect(reports.every((r) => r.aiReviews[0]?.status === 'COMPLETED')).toBe(true);
    // Two on the Boston dinners, none on Chicago or Rolex.
    expect(await prisma.receipt.count()).toBe(5);
  });

  it('only refreshes accounts when demo reports exist, and --reset replaces them', async () => {
    const { workflow } = fakeN8n();
    await seed(workflow.workflow);

    const again = await seed(workflow.workflow);
    expect(again.reports).toHaveLength(0);
    expect(await prisma.expenseReport.count()).toBe(REPORTS.length);

    // A report that does not belong to a demo account survives the reset.
    const other = await prisma.user.create({
      data: {
        email: 'someone@ledgerly.test',
        name: 'Someone',
        passwordHash: 'x',
        roles: ['Employee'],
      },
    });
    await prisma.expenseReport.create({
      data: { submitterId: other.id, title: 'Not demo', businessPurpose: 'x', totalCents: 0 },
    });

    const reset = await seed(workflow.workflow, true);
    expect(reset.reportsDeleted).toBe(REPORTS.length);
    expect(reset.reports).toHaveLength(REPORTS.length);
    expect(await prisma.expenseReport.count()).toBe(REPORTS.length + 1);
    expect(await prisma.auditEvent.count({ where: { action: 'demo.reset' } })).toBe(1);

    // The append-only rule is back on after the reset.
    await expect(prisma.auditEvent.deleteMany()).rejects.toThrow(/append-only/);
    const dana = await prisma.user.findUniqueOrThrow({ where: { email: PEOPLE.dana.email } });
    expect(dana.managerId).not.toBeNull();
  });

  it("--clear deletes the demo reports, submits nothing, and keeps everyone else's", async () => {
    const { workflow } = fakeN8n();
    await seed(workflow.workflow);
    const other = await prisma.user.create({
      data: {
        email: 'teammate@ledgerly.test',
        name: 'Teammate',
        passwordHash: 'x',
        roles: ['Employee'],
      },
    });
    await prisma.expenseReport.create({
      data: {
        submitterId: other.id,
        title: 'Real team report',
        businessPurpose: 'x',
        totalCents: 0,
      },
    });

    const cleared = await seed(workflow.workflow, false, true);
    expect(cleared.reportsDeleted).toBe(REPORTS.length);
    expect(cleared.reports).toHaveLength(0);
    expect((await prisma.expenseReport.findMany()).map((r) => r.title)).toEqual([
      'Real team report',
    ]);
    // The demo accounts still exist and can sign in.
    expect(await prisma.user.count({ where: { email: { endsWith: '@ledgerly.example' } } })).toBe(
      5,
    );
  });
});
