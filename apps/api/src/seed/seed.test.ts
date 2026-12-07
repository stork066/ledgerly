import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reportDetailSchema, reportListResponseSchema } from '@ledgerly/shared';
import { createApp } from '../app.ts';
import { createAuthService } from '../auth/authService.ts';
import { hashSecret, newSessionToken } from '../auth/secrets.ts';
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

async function signIn(email: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const token = newSessionToken();
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashSecret(token),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `Bearer ${token}`;
}

describe('seed', () => {
  it('creates five accounts and fifteen reports in every state, then only refreshes accounts', async () => {
    const memory = createMemoryStorage();
    const first = await seedDemo({ prisma, storage: memory.storage, passwordHash: 'h1', logger });
    expect(first.reportsCreated).toBe(REPORTS.length);
    expect(first.accounts).toHaveLength(5);

    const byStatus = await prisma.expenseReport.groupBy({ by: ['status'], _count: true });
    expect(Object.fromEntries(byStatus.map((g) => [g.status, g._count]))).toEqual({
      DRAFT: 2,
      PENDING_MANAGER: 3,
      PENDING_FINANCE: 1,
      APPROVED: 3,
      REIMBURSED: 4,
      RETURNED: 1,
      REJECTED: 1,
    });
    const receipts = await prisma.receipt.count();
    expect(receipts).toBe(memory.blobs.size);
    expect(receipts).toBeGreaterThanOrEqual(10);

    const second = await seedDemo({ prisma, storage: memory.storage, passwordHash: 'h2', logger });
    expect(second.reportsCreated).toBe(0);
    expect(await prisma.expenseReport.count()).toBe(REPORTS.length);
    const dana = await prisma.user.findUniqueOrThrow({ where: { email: PEOPLE.dana.email } });
    expect(dana.passwordHash).toBe('h2');

    const refreshed = await seedDemo({
      prisma,
      storage: memory.storage,
      passwordHash: 'h3',
      logger,
      refreshDemo: true,
    });
    expect(refreshed.reportsCreated).toBe(2);
    expect(await prisma.expenseReport.count({ where: { status: 'PENDING_MANAGER' } })).toBe(5);
  });

  it('leaves each role a working queue in the app', async () => {
    await seedDemo({ prisma, storage: createMemoryStorage().storage, passwordHash: 'h', logger });
    const app = createApp({
      logger,
      version: 'test',
      webOrigins: ['https://ledgerly.example'],
      prisma,
      auth: createAuthService({ prisma, email: { send: async () => {} } }),
      checkDb: async () => {},
      workflow: createTestWorkflow().workflow,
    });
    const list = async (email: string, scope: string) =>
      reportListResponseSchema.parse(
        (
          await request(app)
            .get(`/api/reports?scope=${scope}`)
            .set('Authorization', await signIn(email))
            .expect(200)
        ).body,
      ).reports;

    const jordanQueue = await list(PEOPLE.jordan.email, 'approvals');
    expect(jordanQueue.map((r) => r.title).sort()).toEqual([
      'Acme Q4 business review, Chicago',
      'Client dinner, Northwind Traders',
      'Training day, Minneapolis',
    ]);
    const suspicious = jordanQueue.find((r) => r.title.startsWith('Client dinner'));
    expect(suspicious?.ai).toMatchObject({ riskScore: 90, verdict: 'REJECT_RECOMMENDED' });

    const finance = await list(PEOPLE.riley.email, 'finance');
    expect(finance.filter((r) => r.status === 'PENDING_FINANCE')).toHaveLength(1);

    // The big report: manager approval must then require Finance, per the live rules.
    const jordan = await signIn(PEOPLE.jordan.email);
    const acme = jordanQueue.find((r) => r.title.startsWith('Acme'));
    const res = await request(app)
      .post(`/api/reports/${acme?.id}/decision`)
      .set('Authorization', jordan)
      .send({ decision: 'APPROVE' })
      .expect(200);
    expect(reportDetailSchema.parse(res.body).status).toBe('PENDING_FINANCE');
    expect(reportDetailSchema.parse(res.body).timeline.length).toBeGreaterThanOrEqual(6);
  });
});
