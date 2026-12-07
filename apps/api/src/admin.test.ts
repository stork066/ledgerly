import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { adminUserListSchema, policySchema } from '@ledgerly/shared';
import { createApp } from './app.ts';
import { createAuthService } from './auth/authService.ts';
import { csvCell } from './exports/csv.ts';
import { createTestWorkflow, createUser } from './testing/fixtures.ts';
import { prisma, resetDb } from './testing/testDb.ts';

const app = createApp({
  logger: pino({ level: 'silent' }),
  version: 'test',
  webOrigins: ['https://ledgerly.example'],
  prisma,
  auth: createAuthService({ prisma, email: { send: async () => {} } }),
  checkDb: async () => {},
  workflow: createTestWorkflow().workflow,
});

const policy = {
  autoApproveThresholdCents: 20_000,
  autoApproveMaxRiskScore: 25,
  financeThresholdCents: 150_000,
  categoryLimitsCents: { MEALS: 8_500, LODGING: null },
};

beforeEach(async () => {
  await resetDb();
  await prisma.policyRule.deleteMany();
  await prisma.policySettings.deleteMany();
});
afterAll(() => prisma.$disconnect());

describe('admin', () => {
  it('only Admins reach the admin endpoints', async () => {
    for (const roles of [['Employee'], ['Manager'], ['Finance']] as const) {
      const user = await createUser({ roles: [...roles] });
      await request(app).get('/api/admin/users').set('Authorization', user.auth).expect(403);
      await request(app)
        .put('/api/admin/policy')
        .set('Authorization', user.auth)
        .send(policy)
        .expect(403);
    }
    await request(app).get('/api/admin/users').expect(401);
  });

  it('assigns roles, manager and department, and audits the change', async () => {
    const admin = await createUser({ roles: ['Admin'] });
    const manager = await createUser({ roles: ['Employee', 'Manager'], name: 'Morgan' });
    const employee = await createUser();

    const res = await request(app)
      .patch(`/api/admin/users/${employee.id}`)
      .set('Authorization', admin.auth)
      .send({
        roles: ['Employee', 'Finance', 'Finance'],
        managerId: manager.id,
        department: ' Sales ',
      })
      .expect(200);
    expect(res.body).toMatchObject({
      roles: ['Employee', 'Finance'],
      manager: { id: manager.id, name: 'Morgan' },
      department: 'Sales',
    });

    const list = adminUserListSchema.parse(
      (await request(app).get('/api/admin/users').set('Authorization', admin.auth).expect(200))
        .body,
    );
    expect(list.users).toHaveLength(3);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'user.updated' } });
    expect(audit).toMatchObject({
      actorId: admin.id,
      before: { roles: ['Employee'], managerId: null },
    });

    // Roles apply on the very next request.
    await request(app)
      .get('/api/exports/reports.csv')
      .set('Authorization', employee.auth)
      .expect(200);
  });

  it('refuses changes that would lock out the admin or break the hierarchy', async () => {
    const admin = await createUser({ roles: ['Admin', 'Manager'] });
    const top = await createUser({ roles: ['Manager'] });
    const middle = await createUser({ roles: ['Manager'], managerId: top.id });
    const plain = await createUser();
    const patch = (id: string, body: object) =>
      request(app).patch(`/api/admin/users/${id}`).set('Authorization', admin.auth).send(body);

    const cases: [string, object, RegExp][] = [
      [admin.id, { roles: ['Manager'], managerId: null, department: null }, /own Admin role/],
      [top.id, { roles: ['Manager'], managerId: top.id, department: null }, /own manager/],
      [top.id, { roles: ['Manager'], managerId: middle.id, department: null }, /loop/],
      [middle.id, { roles: ['Manager'], managerId: plain.id, department: null }, /Manager role/],
    ];
    for (const [id, body, message] of cases) {
      const res = await patch(id, body).expect(400);
      expect(res.body.error.message).toMatch(message);
    }
    await patch(plain.id, { roles: [], managerId: null, department: null }).expect(400);
    await patch('not-a-uuid', { roles: ['Employee'], managerId: null, department: null }).expect(
      404,
    );
  });

  it('reads defaults, then saves thresholds and category limits', async () => {
    const admin = await createUser({ roles: ['Admin'] });
    const before = policySchema.parse(
      (await request(app).get('/api/admin/policy').set('Authorization', admin.auth).expect(200))
        .body,
    );
    expect(before).toMatchObject({
      autoApproveThresholdCents: 10_000,
      financeThresholdCents: 100_000,
    });
    expect(before.categoryLimitsCents.MEALS).toBeNull();

    const saved = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', admin.auth)
      .send(policy)
      .expect(200);
    expect(saved.body).toMatchObject({
      ...policy,
      categoryLimitsCents: { MEALS: 8_500, LODGING: null, AIRFARE: null },
    });
    expect(await prisma.auditEvent.count({ where: { action: 'policy.updated' } })).toBe(1);

    const bad = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', admin.auth)
      .send({ ...policy, autoApproveThresholdCents: 200_000 })
      .expect(400);
    expect(bad.body.error.code).toBe('validation_error');
    await request(app)
      .put('/api/admin/policy')
      .set('Authorization', admin.auth)
      .send({ ...policy, autoApproveMaxRiskScore: 101 })
      .expect(400);
  });
});

describe('CSV export', () => {
  it('neutralizes formulas and quotes properly', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('Smith, Jo')).toBe('"Smith, Jo"');
    expect(csvCell(-12)).toBe('-12');
    expect(csvCell(null)).toBe('');
  });

  it('gives Finance one row per line item of finance-stage reports only', async () => {
    const finance = await createUser({ roles: ['Finance'] });
    const employee = await createUser({ name: 'Dana' });
    const make = (status: 'APPROVED' | 'DRAFT', merchant: string) =>
      prisma.expenseReport.create({
        data: {
          submitterId: employee.id,
          title: 'Trip',
          businessPurpose: 'Client',
          status,
          lineItems: {
            create: [
              {
                category: 'MEALS',
                merchant,
                expenseDate: new Date('2026-11-30'),
                amountCents: 4250,
              },
              {
                category: 'LODGING',
                merchant: 'Hotel',
                expenseDate: new Date('2026-11-30'),
                amountCents: 20000,
              },
            ],
          },
        },
      });
    await make('APPROVED', '=cmd|calc');
    await make('DRAFT', 'Secret draft');

    const res = await request(app)
      .get('/api/exports/reports.csv')
      .set('Authorization', finance.auth)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="ledgerly-expenses-/);
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Report,Title,Status,Submitter/);
    expect(lines[1]).toContain(",'=cmd|calc,");
    expect(lines[1]).toContain('42.50');
    expect(res.text).not.toContain('Secret draft');

    await request(app)
      .get('/api/exports/reports.csv?status=DRAFT')
      .set('Authorization', finance.auth)
      .expect(400);
    await request(app)
      .get('/api/exports/reports.csv')
      .set('Authorization', employee.auth)
      .expect(403);
  });
});
