import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  formatReportNumber,
  reportDetailSchema,
  reportListResponseSchema,
  type LineItemInput,
  type ReportDetail,
} from '@ledgerly/shared';
import { createApp } from './app.ts';
import { createAuthService } from './auth/authService.ts';
import { createMemoryStorage, createTestWorkflow, createUser } from './testing/fixtures.ts';
import { prisma, resetDb } from './testing/testDb.ts';
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER, type AiReviewer } from './workflow/aiReview.ts';

const SECRET = 's'.repeat(64);

interface Sent {
  reportId: string;
  attempt: number;
  totalCents: number;
  lineItems: {
    id: string;
    receipt: { url: string | null; duplicateOf: string[] } | null;
  }[];
  submitter: { name: string; manager: { name: string } | null };
}

function setup(options: { n8n?: 'up' | 'down' | 'none' } = {}) {
  let clock = Date.now();
  const now = () => new Date(clock);
  const sent: Sent[] = [];
  const reviewer: AiReviewer | null =
    options.n8n === 'none'
      ? null
      : {
          async send(body) {
            if (options.n8n === 'down') throw new Error('connect ECONNREFUSED');
            sent.push(JSON.parse(body) as Sent);
          },
        };
  const memory = createMemoryStorage();
  const { workflow, notifications } = createTestWorkflow({
    reviewer,
    receipts: memory.storage,
    now,
  });
  const app = createApp({
    logger: pino({ level: 'silent' }),
    version: 'test',
    webOrigins: ['https://ledgerly.example'],
    prisma,
    auth: createAuthService({ prisma, email: { send: async () => {} } }),
    checkDb: async () => {},
    receipts: memory.storage,
    workflow,
    aiWebhookSecret: SECRET,
    now,
  });

  // Posts a callback exactly as n8n would: signed over `${timestamp}.${body}`.
  function callback(body: unknown, options: { secret?: string; ageSeconds?: number } = {}) {
    const raw = JSON.stringify(body);
    const timestamp = Math.floor(clock / 1000) - (options.ageSeconds ?? 0);
    return request(app)
      .post('/api/webhooks/ai-review')
      .set('Content-Type', 'application/json')
      .set(TIMESTAMP_HEADER, String(timestamp))
      .set(SIGNATURE_HEADER, sign(options.secret ?? SECRET, timestamp, raw))
      .send(raw);
  }

  return {
    app,
    workflow,
    notifications,
    sent,
    callback,
    advance: (ms: number) => (clock += ms),
  };
}

type T = ReturnType<typeof setup>;

const meal = (amountCents: number): LineItemInput => ({
  category: 'MEALS',
  merchant: 'Blue Door Bistro',
  expenseDate: '2026-11-30',
  amountCents,
  details: { mealType: 'DINNER', city: 'Chicago' },
});

async function world() {
  const manager = await createUser({ roles: ['Employee', 'Manager'], name: 'Morgan Manager' });
  const employee = await createUser({ managerId: manager.id, name: 'Dana Employee' });
  const otherManager = await createUser({ roles: ['Employee', 'Manager'] });
  const finance = await createUser({ roles: ['Employee', 'Finance'] });
  const admin = await createUser({ roles: ['Admin'] });
  return { manager, employee, otherManager, finance, admin };
}

async function draft(t: T, auth: string, amounts: number[] = [4250]): Promise<ReportDetail> {
  const res = await request(t.app)
    .post('/api/reports')
    .set('Authorization', auth)
    .send({ title: 'Chicago client visit', businessPurpose: 'Quarterly review with Acme' })
    .expect(201);
  let report = reportDetailSchema.parse(res.body);
  for (const amount of amounts) {
    const added = await request(t.app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', auth)
      .send(meal(amount))
      .expect(201);
    report = reportDetailSchema.parse(added.body);
  }
  return report;
}

async function submit(t: T, auth: string, reportId: string) {
  const res = await request(t.app)
    .post(`/api/reports/${reportId}/submit`)
    .set('Authorization', auth)
    .expect(200);
  await t.workflow.settle();
  return reportDetailSchema.parse(res.body);
}

async function get(t: T, auth: string, reportId: string) {
  const res = await request(t.app).get(`/api/reports/${reportId}`).set('Authorization', auth);
  expect(res.status).toBe(200);
  return reportDetailSchema.parse(res.body);
}

function decide(t: T, auth: string, reportId: string, decision: string, comment?: string) {
  return request(t.app)
    .post(`/api/reports/${reportId}/decision`)
    .set('Authorization', auth)
    .send({ decision, comment });
}

const verdict = (reportId: string, attempt: number, overrides: object = {}) => ({
  reportId,
  attempt,
  riskScore: 10,
  verdict: 'approve',
  summary: 'Within policy.',
  flags: [],
  ...overrides,
});

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('submit', () => {
  it('locks the report, starts AI review and sends n8n a signed payload with receipt links', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth);

    const submitted = await submit(t, employee.auth, report.id);
    // The n8n request runs in the background, so it may already have been accepted.
    expect(['SUBMITTED', 'AI_REVIEW']).toContain(submitted.status);
    expect(submitted.permissions).toMatchObject({ canEdit: false, canSubmit: false });

    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('AI_REVIEW');
    expect(after.aiReview).toMatchObject({ attempt: 1, status: 'PENDING' });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      reportId: report.id,
      attempt: 1,
      totalCents: 4250,
      submitter: { name: 'Dana Employee', manager: { name: 'Morgan Manager' } },
    });
    expect(t.sent[0]?.lineItems[0]?.id).toBe(report.lineItems[0]?.id);

    // Further edits are refused.
    await request(t.app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', employee.auth)
      .send(meal(100))
      .expect(409);
    await request(t.app)
      .post(`/api/reports/${report.id}/submit`)
      .set('Authorization', employee.auth)
      .expect(409);
  });

  it('refuses empty reports and anyone but the submitter', async () => {
    const t = setup();
    const { employee, manager, otherManager } = await world();
    const empty = await draft(t, employee.auth, []);
    const res = await request(t.app)
      .post(`/api/reports/${empty.id}/submit`)
      .set('Authorization', employee.auth);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('report_empty');

    const report = await draft(t, employee.auth);
    // Drafts are invisible to others, so they get 404.
    for (const user of [manager, otherManager]) {
      await request(t.app)
        .post(`/api/reports/${report.id}/submit`)
        .set('Authorization', user.auth)
        .expect(404);
    }
  });

  it('writes the submission and routing to the audit timeline', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth);
    await submit(t, employee.auth, report.id);
    await t.callback(verdict(report.id, 1)).expect(200);

    const timeline = (await get(t, employee.auth, report.id)).timeline;
    expect(timeline.map((e) => e.action)).toEqual([
      'report.created',
      'report.submitted',
      'ai_review.requested',
      'ai_review.completed',
      'report.routed',
    ]);
    expect(timeline[1]?.actor?.name).toBe('Dana Employee');
    expect(timeline[3]?.actor).toBeNull();
    expect(timeline[3]?.description).toBe('AI review finished: Approve, risk score 10, 0 flags');
  });
});

describe('AI review callback', () => {
  it('auto-approves a small clean report straight to Finance', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth, [4250]);
    await submit(t, employee.auth, report.id);

    const res = await t.callback(verdict(report.id, 1)).expect(200);
    expect(res.body).toEqual({ accepted: true });
    await t.workflow.settle();

    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('APPROVED');
    expect(after.aiReview).toMatchObject({
      status: 'COMPLETED',
      riskScore: 10,
      verdict: 'APPROVE',
    });
    expect(t.notifications).toEqual([{ reportId: report.id, status: 'APPROVED' }]);
  });

  it('routes flagged or large reports to the manager, with flags on the line items', async () => {
    const t = setup();
    const { employee, manager } = await world();
    const report = await draft(t, employee.auth, [9000]);
    const lineItemId = report.lineItems[0]?.id;
    await submit(t, employee.auth, report.id);
    await t
      .callback(
        verdict(report.id, 1, {
          riskScore: 72,
          verdict: 'review',
          flags: [
            { lineItemId, code: 'meal_cap', severity: 'high', reason: 'Over the $40 dinner limit' },
          ],
        }),
      )
      .expect(200);
    await t.workflow.settle();

    const seen = await get(t, manager.auth, report.id);
    expect(seen.status).toBe('PENDING_MANAGER');
    expect(seen.aiReview?.flags).toEqual([
      { lineItemId, code: 'meal_cap', severity: 'high', reason: 'Over the $40 dinner limit' },
    ]);
    expect(seen.permissions.decisionStep).toBe('MANAGER');
    expect(t.notifications).toEqual([{ reportId: report.id, status: 'PENDING_MANAGER' }]);
  });

  it('is idempotent: a repeated or late callback changes nothing', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth, [9000]);
    await submit(t, employee.auth, report.id);
    await t.callback(verdict(report.id, 1, { riskScore: 80, verdict: 'review' })).expect(200);

    const again = await t.callback(verdict(report.id, 1)).expect(200);
    expect(again.body).toEqual({ accepted: false });
    const wrongAttempt = await t.callback(verdict(report.id, 2)).expect(200);
    expect(wrongAttempt.body).toEqual({ accepted: false });

    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('PENDING_MANAGER');
    expect(after.aiReview?.riskScore).toBe(80);
  });

  it('rejects unsigned, wrongly signed, replayed and malformed callbacks', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth);
    await submit(t, employee.auth, report.id);

    await request(t.app).post('/api/webhooks/ai-review').send(verdict(report.id, 1)).expect(401);
    await t.callback(verdict(report.id, 1), { secret: 'x'.repeat(64) }).expect(401);
    await t.callback(verdict(report.id, 1), { ageSeconds: 600 }).expect(401);
    await t.callback({ reportId: report.id, attempt: 1, verdict: 'approve' }).expect(400);

    expect((await get(t, employee.auth, report.id)).status).toBe('AI_REVIEW');
  });

  it('cannot be used to change routing thresholds or anything outside the review', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth, [250_000]);
    await submit(t, employee.auth, report.id);
    await t
      .callback({
        ...verdict(report.id, 1, { riskScore: 0 }),
        status: 'REIMBURSED',
        autoApproveThresholdCents: 99_999_999,
      })
      .expect(200);
    expect((await get(t, employee.auth, report.id)).status).toBe('PENDING_MANAGER');
  });
});

describe('when n8n is slow or down', () => {
  it('routes to the manager as "AI unavailable" if n8n cannot be reached', async () => {
    const t = setup({ n8n: 'down' });
    const { employee } = await world();
    const report = await draft(t, employee.auth);
    await submit(t, employee.auth, report.id);

    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('PENDING_MANAGER');
    expect(after.aiReview?.status).toBe('UNAVAILABLE');
    expect(after.timeline.at(-2)?.description).toBe(
      'AI review unavailable: the AI reviewer could not be reached',
    );
  });

  it('routes to the manager when n8n is not configured', async () => {
    const t = setup({ n8n: 'none' });
    const { employee } = await world();
    const report = await draft(t, employee.auth);
    await submit(t, employee.auth, report.id);
    expect((await get(t, employee.auth, report.id)).aiReview?.status).toBe('UNAVAILABLE');
  });

  it('times out after 60 seconds without a callback, and ignores the late callback', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await draft(t, employee.auth);
    await submit(t, employee.auth, report.id);

    t.advance(59_000);
    expect(await t.workflow.expireOverdue()).toBe(0);
    t.advance(2_000);
    expect(await t.workflow.expireOverdue()).toBe(1);

    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('PENDING_MANAGER');
    expect(after.aiReview).toMatchObject({ status: 'UNAVAILABLE' });

    const late = await t.callback(verdict(report.id, 1)).expect(200);
    expect(late.body).toEqual({ accepted: false });
    expect((await get(t, employee.auth, report.id)).status).toBe('PENDING_MANAGER');
  });
});

describe('approvals', () => {
  // A report waiting for the manager (AI flagged it).
  async function pendingManager(t: T, auth: string, amounts = [9000]) {
    const report = await draft(t, auth, amounts);
    await submit(t, auth, report.id);
    await t.callback(verdict(report.id, 1, { riskScore: 60, verdict: 'review' })).expect(200);
    await t.workflow.settle();
    t.notifications.length = 0;
    return report;
  }

  it('manager approves a report under the finance threshold: Approved', async () => {
    const t = setup();
    const { employee, manager } = await world();
    const report = await pendingManager(t, employee.auth);

    const res = await decide(t, manager.auth, report.id, 'APPROVE').expect(200);
    const after = reportDetailSchema.parse(res.body);
    expect(after.status).toBe('APPROVED');
    expect(after.approvals).toMatchObject([
      { step: 'MANAGER', decision: 'APPROVED', approver: { name: 'Morgan Manager' } },
    ]);
    await t.workflow.settle();
    expect(t.notifications).toEqual([{ reportId: report.id, status: 'APPROVED' }]);
  });

  it('over the finance threshold, Finance must approve as well', async () => {
    const t = setup();
    const { employee, manager, finance } = await world();
    const report = await pendingManager(t, employee.auth, [80_000, 40_000]);

    await decide(t, manager.auth, report.id, 'APPROVE').expect(200);
    expect((await get(t, employee.auth, report.id)).status).toBe('PENDING_FINANCE');
    // The manager cannot take the finance step too.
    await decide(t, manager.auth, report.id, 'APPROVE').expect(403);

    const res = await decide(t, finance.auth, report.id, 'APPROVE').expect(200);
    expect(reportDetailSchema.parse(res.body).status).toBe('APPROVED');
  });

  it('requires a comment to reject or return', async () => {
    const t = setup();
    const { employee, manager } = await world();
    const report = await pendingManager(t, employee.auth);

    const res = await decide(t, manager.auth, report.id, 'RETURN', '   ').expect(400);
    expect(res.body.error.code).toBe('validation_error');
    await decide(t, manager.auth, report.id, 'REJECT').expect(400);
    await decide(t, manager.auth, report.id, 'MAYBE', 'hm').expect(400);
  });

  it('a returned report can be fixed and resubmitted as a new AI review attempt', async () => {
    const t = setup();
    const { employee, manager } = await world();
    const report = await pendingManager(t, employee.auth);

    await decide(t, manager.auth, report.id, 'RETURN', 'Please attach the receipt').expect(200);
    const returned = await get(t, employee.auth, report.id);
    expect(returned.status).toBe('RETURNED');
    expect(returned.permissions.canEdit).toBe(true);
    expect(returned.timeline.at(-1)).toMatchObject({
      action: 'report.returned',
      comment: 'Please attach the receipt',
    });

    await submit(t, employee.auth, report.id);
    expect(t.sent.at(-1)?.attempt).toBe(2);
    expect((await get(t, employee.auth, report.id)).aiReview).toMatchObject({
      attempt: 2,
      status: 'PENDING',
    });
  });

  it('rejection is final', async () => {
    const t = setup();
    const { employee, manager } = await world();
    const report = await pendingManager(t, employee.auth);
    await decide(t, manager.auth, report.id, 'REJECT', 'Personal expense').expect(200);
    const after = await get(t, employee.auth, report.id);
    expect(after.status).toBe('REJECTED');
    expect(after.permissions.canEdit).toBe(false);
    await decide(t, manager.auth, report.id, 'APPROVE').expect(409);
  });

  it('only the direct manager decides; others get 403 or 404', async () => {
    const t = setup();
    const { employee, otherManager, finance, admin } = await world();
    const report = await pendingManager(t, employee.auth);

    await decide(t, otherManager.auth, report.id, 'APPROVE').expect(404);
    await decide(t, finance.auth, report.id, 'APPROVE').expect(403);
    await decide(t, admin.auth, report.id, 'APPROVE').expect(403);
  });

  it('nobody approves their own report, not even a manager who is their own manager', async () => {
    const t = setup();
    const boss = await createUser({ roles: ['Employee', 'Manager', 'Finance', 'Admin'] });
    await prisma.user.update({ where: { id: boss.id }, data: { managerId: boss.id } });
    const report = await pendingManager(t, boss.auth);

    const res = await decide(t, boss.auth, report.id, 'APPROVE').expect(403);
    expect(res.body.error.message).toMatch(/own report/);
  });

  it('an Admin takes the manager step for submitters with no manager', async () => {
    const t = setup();
    const { admin } = await world();
    const loner = await createUser();
    const report = await pendingManager(t, loner.auth);

    const queue = await request(t.app)
      .get('/api/reports?scope=approvals')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(reportListResponseSchema.parse(queue.body).reports.map((r) => r.id)).toEqual([
      report.id,
    ]);
    await decide(t, admin.auth, report.id, 'APPROVE').expect(200);
  });

  it('Finance marks approved reports reimbursed; nobody else can', async () => {
    const t = setup();
    const { employee, manager, finance } = await world();
    const report = await pendingManager(t, employee.auth);

    const early = await request(t.app)
      .post(`/api/reports/${report.id}/reimburse`)
      .set('Authorization', finance.auth);
    expect(early.status).toBe(409);

    await decide(t, manager.auth, report.id, 'APPROVE').expect(200);
    await request(t.app)
      .post(`/api/reports/${report.id}/reimburse`)
      .set('Authorization', manager.auth)
      .expect(403);
    const res = await request(t.app)
      .post(`/api/reports/${report.id}/reimburse`)
      .set('Authorization', finance.auth)
      .expect(200);
    expect(reportDetailSchema.parse(res.body).status).toBe('REIMBURSED');
    await t.workflow.settle();
    expect(t.notifications.at(-1)).toEqual({ reportId: report.id, status: 'REIMBURSED' });
  });
});

describe('queues', () => {
  it('shows each role its own queue and refuses queues a role does not have', async () => {
    const t = setup();
    const { employee, manager, otherManager, finance } = await world();
    const waiting = await draft(t, employee.auth, [9000]);
    await submit(t, employee.auth, waiting.id);
    await t.callback(verdict(waiting.id, 1, { verdict: 'review' })).expect(200);
    const auto = await draft(t, employee.auth, [1000]);
    await submit(t, employee.auth, auto.id);
    await t.callback(verdict(auto.id, 1)).expect(200);
    await draft(t, employee.auth);

    const list = async (auth: string, scope: string) =>
      reportListResponseSchema.parse(
        (
          await request(t.app)
            .get(`/api/reports?scope=${scope}`)
            .set('Authorization', auth)
            .expect(200)
        ).body,
      ).reports;

    expect((await list(manager.auth, 'approvals')).map((r) => r.id)).toEqual([waiting.id]);
    expect(await list(otherManager.auth, 'approvals')).toEqual([]);
    const financeQueue = await list(finance.auth, 'finance');
    expect(financeQueue.map((r) => r.id)).toEqual([auto.id]);
    expect(financeQueue[0]?.ai).toEqual({ status: 'COMPLETED', riskScore: 10, verdict: 'APPROVE' });
    expect(await list(employee.auth, 'mine')).toHaveLength(3);

    await request(t.app)
      .get('/api/reports?scope=approvals')
      .set('Authorization', employee.auth)
      .expect(403);
    await request(t.app)
      .get('/api/reports?scope=finance')
      .set('Authorization', manager.auth)
      .expect(403);
  });
});

describe('duplicate receipts', () => {
  it('tells n8n which other reports carry the same receipt file or the same OCR reading', async () => {
    const t = setup();
    const { employee } = await world();
    const attach = async (report: ReportDetail, hash: string, total: number) =>
      prisma.receipt.create({
        data: {
          reportId: report.id,
          lineItemId: report.lineItems[0]?.id,
          blobPath: `${report.id}/${hash}-${total}`,
          fileName: 'receipt.png',
          contentType: 'image/png',
          sizeBytes: 10,
          contentSha256: hash,
          ocrJson: {
            fields: {
              merchant: 'BIG SLICE PIZZERIA',
              date: '2026-12-07',
              totalCents: total,
              taxCents: null,
              currency: 'USD',
              confidence: 0.98,
            },
          },
        },
      });
    const first = await draft(t, employee.auth, [1450]);
    await attach(first, 'aaa', 1500);
    const sameFile = await draft(t, employee.auth, [1470]);
    await attach(sameFile, 'aaa', 1500);
    const rephotographed = await draft(t, employee.auth, [1500]);
    await attach(rephotographed, 'bbb', 1500);
    const unrelated = await draft(t, employee.auth, [900]);
    await attach(unrelated, 'ccc', 900);

    for (const report of [sameFile, rephotographed, unrelated]) {
      await submit(t, employee.auth, report.id);
    }
    const duplicates = t.sent.map((s) => s.lineItems[0]?.receipt?.duplicateOf);
    const number = (r: ReportDetail) => formatReportNumber(r.reportNumber);
    expect(duplicates[0]).toEqual([number(first), number(rephotographed)]);
    expect(duplicates[1]).toEqual([number(first), number(sameFile)]);
    expect(duplicates[2]).toEqual([]);
  });
});
