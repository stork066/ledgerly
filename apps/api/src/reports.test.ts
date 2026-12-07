import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  reportDetailSchema,
  reportListResponseSchema,
  receiptSchema,
  receiptUploadResponseSchema,
  type LineItemInput,
  type ReportStatus,
} from '@ledgerly/shared';
import { createApp } from './app.ts';
import { createAuthService } from './auth/authService.ts';
import type { ReceiptOcr } from './receipts/ocr.ts';
import {
  createMemoryStorage,
  createTestWorkflow,
  createUser,
  JPEG_BYTES,
  PDF_BYTES,
} from './testing/fixtures.ts';
import { prisma, resetDb } from './testing/testDb.ts';

const logger = pino({ level: 'silent' });

const OCR_RESULT = {
  fields: {
    merchant: 'Blue Door Bistro',
    city: 'Chicago',
    date: '2026-11-30',
    totalCents: 4250,
    taxCents: 350,
    currency: 'USD',
    confidence: 0.97,
  },
  raw: { docType: 'receipt.retailMeal' },
};

function setup(options: { ocr?: ReceiptOcr | null; withStorage?: boolean } = {}) {
  const memory = createMemoryStorage();
  const app = createApp({
    logger,
    version: 'test',
    webOrigins: ['https://ledgerly.example'],
    prisma,
    auth: createAuthService({ prisma, email: { send: async () => {} } }),
    checkDb: async () => {},
    workflow: createTestWorkflow().workflow,
    receipts: options.withStorage === false ? null : memory.storage,
    ocr: options.ocr === undefined ? { analyze: async () => OCR_RESULT } : options.ocr,
  });
  return { app, ...memory };
}

const meal = (overrides: Partial<LineItemInput> = {}): LineItemInput =>
  ({
    category: 'MEALS',
    merchant: 'Blue Door Bistro',
    expenseDate: '2026-11-30',
    amountCents: 4250,
    taxCents: 350,
    description: 'Team dinner',
    details: { mealType: 'DINNER', city: 'Chicago', engagementCode: 'eng-1234' },
    ...overrides,
  }) as LineItemInput;

// An employee with a manager, plus one report of theirs.
async function world() {
  const manager = await createUser({ roles: ['Employee', 'Manager'], name: 'Morgan Manager' });
  const employee = await createUser({ managerId: manager.id, name: 'Dana Employee' });
  const otherManager = await createUser({ roles: ['Employee', 'Manager'] });
  const stranger = await createUser();
  const finance = await createUser({ roles: ['Employee', 'Finance'] });
  const admin = await createUser({ roles: ['Admin'] });
  return { manager, employee, otherManager, stranger, finance, admin };
}

async function createReport(app: ReturnType<typeof setup>['app'], auth: string) {
  const res = await request(app)
    .post('/api/reports')
    .set('Authorization', auth)
    .send({ title: 'Chicago client visit', businessPurpose: 'Quarterly review with Acme' })
    .expect(201);
  return reportDetailSchema.parse(res.body);
}

const setStatus = (id: string, status: ReportStatus) =>
  prisma.expenseReport.update({ where: { id }, data: { status } });

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('reports: authentication and roles', () => {
  it('requires a session on every report route', async () => {
    const { app } = setup();
    await request(app).get('/api/reports').expect(401);
    await request(app).post('/api/reports').send({}).expect(401);
    await request(app).get('/api/reports/00000000-0000-4000-8000-000000000000').expect(401);
  });

  it('only users with the Employee role can create reports', async () => {
    const { app } = setup();
    const financeOnly = await createUser({ roles: ['Finance'] });
    await request(app)
      .post('/api/reports')
      .set('Authorization', financeOnly.auth)
      .send({ title: 'x', businessPurpose: 'y' })
      .expect(403);
  });
});

describe('reports: create, list, read', () => {
  it('creates a draft and writes an audit event with the correlation id', async () => {
    const { app } = setup();
    const { employee } = await world();
    const res = await request(app)
      .post('/api/reports')
      .set('Authorization', employee.auth)
      .set('X-Correlation-Id', 'corr-create-1')
      .send({ title: '  Chicago client visit ', businessPurpose: 'Quarterly review' })
      .expect(201);
    const report = reportDetailSchema.parse(res.body);
    expect(report).toMatchObject({
      title: 'Chicago client visit',
      status: 'DRAFT',
      currency: 'USD',
      totalCents: 0,
      permissions: { canEdit: true },
    });

    const audit = await prisma.auditEvent.findMany({ where: { reportId: report.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'report.created',
      actorId: employee.id,
      correlationId: 'corr-create-1',
    });
  });

  it('rejects invalid input', async () => {
    const { app } = setup();
    const { employee } = await world();
    await request(app)
      .post('/api/reports')
      .set('Authorization', employee.auth)
      .send({ title: '', businessPurpose: 'x', currency: 'XYZ' })
      .expect(400);
  });

  it("lists only the signed-in user's own reports", async () => {
    const { app } = setup();
    const { employee, stranger } = await world();
    await createReport(app, employee.auth);
    await createReport(app, stranger.auth);

    const res = await request(app)
      .get('/api/reports')
      .set('Authorization', employee.auth)
      .expect(200);
    const { reports } = reportListResponseSchema.parse(res.body);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.submitter.id).toBe(employee.id);
  });

  it('hides drafts from everyone but the submitter', async () => {
    const { app } = setup();
    const { employee, manager, finance, admin, stranger } = await world();
    const report = await createReport(app, employee.auth);

    await request(app)
      .get(`/api/reports/${report.id}`)
      .set('Authorization', employee.auth)
      .expect(200);
    for (const user of [manager, finance, admin, stranger]) {
      await request(app)
        .get(`/api/reports/${report.id}`)
        .set('Authorization', user.auth)
        .expect(404);
    }
  });

  it('lets the direct manager, Finance and Admin read a submitted report, read-only', async () => {
    const { app } = setup();
    const { employee, manager, finance, admin } = await world();
    const report = await createReport(app, employee.auth);
    await setStatus(report.id, 'PENDING_MANAGER');

    for (const user of [manager, finance, admin]) {
      const res = await request(app)
        .get(`/api/reports/${report.id}`)
        .set('Authorization', user.auth)
        .expect(200);
      expect(reportDetailSchema.parse(res.body).permissions.canEdit).toBe(false);
    }
  });

  it('hides submitted reports from other employees and other managers', async () => {
    const { app } = setup();
    const { employee, stranger, otherManager } = await world();
    const report = await createReport(app, employee.auth);
    await setStatus(report.id, 'PENDING_MANAGER');

    for (const user of [stranger, otherManager]) {
      await request(app)
        .get(`/api/reports/${report.id}`)
        .set('Authorization', user.auth)
        .expect(404);
    }
  });

  it('requires the Manager role, not just the manager link', async () => {
    const { app } = setup();
    const formerManager = await createUser({ roles: ['Employee'] });
    const employee = await createUser({ managerId: formerManager.id });
    const report = await createReport(app, employee.auth);
    await setStatus(report.id, 'PENDING_MANAGER');
    await request(app)
      .get(`/api/reports/${report.id}`)
      .set('Authorization', formerManager.auth)
      .expect(404);
  });

  it('answers 404 for malformed and unknown ids', async () => {
    const { app } = setup();
    const { employee } = await world();
    await request(app)
      .get('/api/reports/not-a-uuid')
      .set('Authorization', employee.auth)
      .expect(404);
    await request(app)
      .get('/api/reports/00000000-0000-4000-8000-000000000000')
      .set('Authorization', employee.auth)
      .expect(404);
  });
});

describe('reports: editing', () => {
  it('lets the submitter edit a draft', async () => {
    const { app } = setup();
    const { employee } = await world();
    const report = await createReport(app, employee.auth);
    const res = await request(app)
      .patch(`/api/reports/${report.id}`)
      .set('Authorization', employee.auth)
      .send({ title: 'Renamed' })
      .expect(200);
    expect(reportDetailSchema.parse(res.body).title).toBe('Renamed');
  });

  it('refuses edits by anyone else: 403 if they can see it, 404 if not', async () => {
    const { app } = setup();
    const { employee, manager, admin, stranger } = await world();
    const report = await createReport(app, employee.auth);

    await request(app)
      .patch(`/api/reports/${report.id}`)
      .set('Authorization', stranger.auth)
      .send({ title: 'x' })
      .expect(404);
    await setStatus(report.id, 'RETURNED');
    for (const user of [manager, admin]) {
      await request(app)
        .patch(`/api/reports/${report.id}`)
        .set('Authorization', user.auth)
        .send({ title: 'x' })
        .expect(403);
      await request(app)
        .post(`/api/reports/${report.id}/line-items`)
        .set('Authorization', user.auth)
        .send(meal())
        .expect(403);
    }
    await request(app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', stranger.auth)
      .send(meal())
      .expect(404);
  });

  it('locks reports once they are submitted, and reopens them when returned', async () => {
    const { app } = setup();
    const { employee } = await world();
    const report = await createReport(app, employee.auth);

    for (const status of [
      'SUBMITTED',
      'AI_REVIEW',
      'PENDING_MANAGER',
      'PENDING_FINANCE',
      'APPROVED',
      'REJECTED',
      'REIMBURSED',
    ] as const) {
      await setStatus(report.id, status);
      const res = await request(app)
        .patch(`/api/reports/${report.id}`)
        .set('Authorization', employee.auth)
        .send({ title: 'x' });
      expect(res.status, status).toBe(409);
      expect(res.body.error.code).toBe('report_locked');
    }
    await setStatus(report.id, 'RETURNED');
    await request(app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', employee.auth)
      .send(meal())
      .expect(201);
  });
});

describe('line items', () => {
  it('adds, updates and deletes line items and keeps the total in sync', async () => {
    const { app } = setup();
    const { employee } = await world();
    const report = await createReport(app, employee.auth);
    const base = `/api/reports/${report.id}/line-items`;

    await request(app).post(base).set('Authorization', employee.auth).send(meal()).expect(201);
    let res;
    res = await request(app)
      .post(base)
      .set('Authorization', employee.auth)
      .send({
        category: 'LODGING',
        merchant: 'Hotel Lux',
        expenseDate: '2026-11-29',
        amountCents: 31000,
        details: { city: 'Chicago', nights: 1 },
      })
      .expect(201);
    let detail = reportDetailSchema.parse(res.body);
    expect(detail.totalCents).toBe(35250);
    expect(detail.lineItems).toHaveLength(2);
    const lodging = detail.lineItems.find((item) => item.category === 'LODGING');
    const dinner = detail.lineItems.find((item) => item.category === 'MEALS');
    expect(dinner?.details).toEqual({
      mealType: 'DINNER',
      city: 'Chicago',
      engagementCode: 'ENG-1234',
    });

    res = await request(app)
      .put(`${base}/${dinner?.id}`)
      .set('Authorization', employee.auth)
      .send(meal({ amountCents: 5000 }))
      .expect(200);
    expect(reportDetailSchema.parse(res.body).totalCents).toBe(36000);

    res = await request(app)
      .delete(`${base}/${lodging?.id}`)
      .set('Authorization', employee.auth)
      .expect(200);
    detail = reportDetailSchema.parse(res.body);
    expect(detail.totalCents).toBe(5000);
    expect(detail.lineItems).toHaveLength(1);
  });

  it('validates amounts, dates and category-specific details', async () => {
    const { app } = setup();
    const { employee } = await world();
    const report = await createReport(app, employee.auth);
    const post = (body: object) =>
      request(app)
        .post(`/api/reports/${report.id}/line-items`)
        .set('Authorization', employee.auth)
        .send(body);

    await post(meal({ amountCents: 0 })).expect(400);
    await post(meal({ amountCents: 12.5 })).expect(400);
    await post(meal({ taxCents: 999999 })).expect(400);
    await post(meal({ expenseDate: '2099-01-01' })).expect(400);
    await post({ ...meal(), category: 'AIRFARE', details: { nights: 2 } }).expect(400);
    await post(meal({ details: { engagementCode: 'ACME' } } as Partial<LineItemInput>)).expect(400);
    await post({ ...meal(), category: 'TRAVEL' }).expect(400);
    expect(await prisma.lineItem.count()).toBe(0);
  });

  it("cannot touch a line item through another report's URL", async () => {
    const { app } = setup();
    const { employee } = await world();
    const first = await createReport(app, employee.auth);
    const second = await createReport(app, employee.auth);
    const res = await request(app)
      .post(`/api/reports/${first.id}/line-items`)
      .set('Authorization', employee.auth)
      .send(meal())
      .expect(201);
    const itemId = reportDetailSchema.parse(res.body).lineItems[0]?.id;

    await request(app)
      .put(`/api/reports/${second.id}/line-items/${itemId}`)
      .set('Authorization', employee.auth)
      .send(meal())
      .expect(404);
    await request(app)
      .delete(`/api/reports/${second.id}/line-items/${itemId}`)
      .set('Authorization', employee.auth)
      .expect(404);
  });
});

describe('receipts', () => {
  async function uploadReceipt(
    t: ReturnType<typeof setup>,
    auth: string,
    reportId: string,
    bytes = JPEG_BYTES,
  ) {
    const res = await request(t.app)
      .post(`/api/reports/${reportId}/receipts/upload-url`)
      .set('Authorization', auth)
      .send({ contentType: 'image/jpeg', sizeBytes: bytes.length })
      .expect(200);
    const upload = receiptUploadResponseSchema.parse(res.body);
    t.blobs.set(upload.blobPath, bytes);
    return upload;
  }

  it('issues a 5-minute write-only upload URL under the report folder', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id);

    expect(upload.blobPath.startsWith(`${report.id}/`)).toBe(true);
    expect(upload.uploadUrl).toContain('sp=cw');
    expect(upload.headers['x-ms-blob-type']).toBe('BlockBlob');
    const ttl = Date.parse(upload.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(4 * 60_000);
    expect(ttl).toBeLessThanOrEqual(5 * 60_000);
  });

  it('rejects other file types and files over 10 MB before issuing a URL', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const url = `/api/reports/${report.id}/receipts/upload-url`;
    await request(t.app)
      .post(url)
      .set('Authorization', employee.auth)
      .send({ contentType: 'text/html', sizeBytes: 10 })
      .expect(400);
    await request(t.app)
      .post(url)
      .set('Authorization', employee.auth)
      .send({ contentType: 'image/png', sizeBytes: 10 * 1024 * 1024 + 1 })
      .expect(400);
  });

  it('only the submitter of an editable report gets upload URLs', async () => {
    const t = setup();
    const { employee, manager, stranger } = await world();
    const report = await createReport(t.app, employee.auth);
    const url = `/api/reports/${report.id}/receipts/upload-url`;
    const body = { contentType: 'image/jpeg', sizeBytes: 100 };
    await request(t.app).post(url).set('Authorization', stranger.auth).send(body).expect(404);
    await setStatus(report.id, 'PENDING_MANAGER');
    await request(t.app).post(url).set('Authorization', manager.auth).send(body).expect(403);
    await request(t.app).post(url).set('Authorization', employee.auth).send(body).expect(409);
  });

  it('saves an uploaded receipt with OCR fields and lets it be attached to a line item', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id);

    const res = await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'dinner.jpg' })
      .expect(201);
    const receipt = receiptSchema.parse(res.body);
    expect(receipt).toMatchObject({
      contentType: 'image/jpeg',
      fileName: 'dinner.jpg',
      lineItemId: null,
    });
    expect(receipt.ocr).toEqual(OCR_RESULT.fields);
    const stored = await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } });
    expect(stored.ocrConfidence).toBe(0.97);

    const item = await request(t.app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', employee.auth)
      .send(meal({ receiptId: receipt.id }))
      .expect(201);
    const detail = reportDetailSchema.parse(item.body);
    expect(detail.lineItems[0]?.receipt?.id).toBe(receipt.id);
    expect(detail.unattachedReceipts).toHaveLength(0);

    // Saving the same upload twice is refused.
    await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'dinner.jpg' })
      .expect(409);
  });

  it('detects the real file type and deletes uploads that are not receipts', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(
      t,
      employee.auth,
      report.id,
      Buffer.from('<html><script>alert(1)</script>'),
    );

    const res = await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'receipt.jpg' })
      .expect(400);
    expect(res.body.error.code).toBe('invalid_receipt');
    expect(t.deleted).toContain(upload.blobPath);
    expect(await prisma.receipt.count()).toBe(0);
  });

  it('records a PDF as a PDF whatever the browser claimed', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id, PDF_BYTES);
    const res = await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'hotel.pdf' })
      .expect(201);
    expect(receiptSchema.parse(res.body).contentType).toBe('application/pdf');
  });

  it('deletes uploads over 10 MB', async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id);
    t.blobs.set(upload.blobPath, Buffer.concat([JPEG_BYTES, Buffer.alloc(10 * 1024 * 1024)]));
    await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'huge.jpg' })
      .expect(400);
    expect(t.deleted).toContain(upload.blobPath);
  });

  it("refuses blobs outside the report's folder and uploads that never happened", async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const other = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, other.id);
    const confirm = (blobPath: string) =>
      request(t.app)
        .post(`/api/reports/${report.id}/receipts`)
        .set('Authorization', employee.auth)
        .send({ blobPath, fileName: 'r.jpg' });

    await confirm(upload.blobPath).expect(400);
    await confirm(`${report.id}/00000000-0000-4000-8000-000000000000`).expect(400);
  });

  it('still saves the receipt when OCR fails', async () => {
    const t = setup({
      ocr: {
        analyze: async () => {
          throw new Error('Document Intelligence is down');
        },
      },
    });
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id);
    const res = await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'r.jpg' })
      .expect(201);
    expect(receiptSchema.parse(res.body).ocr).toBeNull();
  });

  it("cannot attach another report's receipt to a line item", async () => {
    const t = setup();
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    const other = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, other.id);
    const saved = await request(t.app)
      .post(`/api/reports/${other.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'r.jpg' })
      .expect(201);

    await request(t.app)
      .post(`/api/reports/${report.id}/line-items`)
      .set('Authorization', employee.auth)
      .send(meal({ receiptId: saved.body.id }))
      .expect(400);
    expect(await prisma.lineItem.count()).toBe(0);
  });

  it('gives a short-lived read URL to readers only', async () => {
    const t = setup();
    const { employee, manager, stranger, finance } = await world();
    const report = await createReport(t.app, employee.auth);
    const upload = await uploadReceipt(t, employee.auth, report.id);
    const saved = await request(t.app)
      .post(`/api/reports/${report.id}/receipts`)
      .set('Authorization', employee.auth)
      .send({ blobPath: upload.blobPath, fileName: 'r.jpg' })
      .expect(201);
    const url = `/api/reports/${report.id}/receipts/${saved.body.id}/url`;

    const own = await request(t.app).get(url).set('Authorization', employee.auth).expect(200);
    expect(own.body.url).toContain('sp=r');
    expect(own.body.url).toContain('rsct=image/jpeg');
    await request(t.app).get(url).set('Authorization', manager.auth).expect(404);

    await setStatus(report.id, 'PENDING_MANAGER');
    await request(t.app).get(url).set('Authorization', manager.auth).expect(200);
    await request(t.app).get(url).set('Authorization', finance.auth).expect(200);
    await request(t.app).get(url).set('Authorization', stranger.auth).expect(404);
  });

  it('answers 503 when receipt storage is not configured', async () => {
    const t = setup({ withStorage: false });
    const { employee } = await world();
    const report = await createReport(t.app, employee.auth);
    await request(t.app)
      .post(`/api/reports/${report.id}/receipts/upload-url`)
      .set('Authorization', employee.auth)
      .send({ contentType: 'image/jpeg', sizeBytes: 100 })
      .expect(503);
  });
});
