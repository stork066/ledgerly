import { describe, expect, it } from 'vitest';
import type { AiFlag } from '@ledgerly/shared';
import { canReimburse, decisionStepFor, type ReportOwnership } from '../reports/access.ts';
import { routeAfterAiReview, statusAfterApproval, type AiOutcome } from './routing.ts';

const policy = {
  autoApproveThresholdCents: 10_000,
  autoApproveMaxRiskScore: 30,
  financeThresholdCents: 100_000,
};
const clean: AiOutcome = { status: 'COMPLETED', riskScore: 10, verdict: 'APPROVE', flags: [] };
const flag = (severity: AiFlag['severity']): AiFlag => ({
  lineItemId: null,
  code: 'meal_cap',
  severity,
  reason: 'Over the dinner limit',
});

describe('routeAfterAiReview', () => {
  it('approves a small, clean, low-risk report by policy (straight to Finance)', () => {
    expect(routeAfterAiReview(9_999, clean, policy).status).toBe('APPROVED');
    expect(routeAfterAiReview(10_000, clean, policy).status).toBe('APPROVED');
  });

  it('sends everything else to the manager', () => {
    const cases: [number, AiOutcome][] = [
      [10_001, clean],
      [5_000, { ...clean, riskScore: 31 }],
      [5_000, { ...clean, verdict: 'REVIEW' }],
      [5_000, { ...clean, verdict: 'REJECT_RECOMMENDED' }],
      [5_000, { ...clean, flags: [flag('medium')] }],
      [5_000, { ...clean, flags: [flag('high')] }],
      [5_000, { status: 'UNAVAILABLE' }],
    ];
    for (const [total, ai] of cases) {
      expect(routeAfterAiReview(total, ai, policy).status).toBe('PENDING_MANAGER');
    }
  });

  it('tolerates low-severity notes', () => {
    expect(routeAfterAiReview(5_000, { ...clean, flags: [flag('low')] }, policy).status).toBe(
      'APPROVED',
    );
  });

  it('never auto-approves above the finance threshold, even if an admin sets them oddly', () => {
    const odd = { ...policy, autoApproveThresholdCents: 500_000 };
    expect(routeAfterAiReview(200_000, clean, odd).status).toBe('PENDING_MANAGER');
  });
});

describe('statusAfterApproval', () => {
  it('needs Finance for manager approvals over the finance threshold', () => {
    expect(statusAfterApproval('MANAGER', 100_000, policy)).toBe('APPROVED');
    expect(statusAfterApproval('MANAGER', 100_001, policy)).toBe('PENDING_FINANCE');
    expect(statusAfterApproval('FINANCE', 500_000, policy)).toBe('APPROVED');
  });
});

describe('decisionStepFor and canReimburse', () => {
  const report = (overrides: Partial<ReportOwnership> = {}): ReportOwnership => ({
    submitterId: 'employee',
    submitterManagerId: 'manager',
    status: 'PENDING_MANAGER',
    ...overrides,
  });

  it('gives the manager step to the direct manager with the Manager role only', () => {
    expect(decisionStepFor({ id: 'manager', roles: ['Manager'] }, report())).toBe('MANAGER');
    expect(decisionStepFor({ id: 'manager', roles: ['Employee'] }, report())).toBeNull();
    expect(decisionStepFor({ id: 'other', roles: ['Manager'] }, report())).toBeNull();
    expect(decisionStepFor({ id: 'fin', roles: ['Finance'] }, report())).toBeNull();
    expect(decisionStepFor({ id: 'admin', roles: ['Admin'] }, report())).toBeNull();
  });

  it('lets an Admin take the manager step when the submitter has no manager', () => {
    const orphan = report({ submitterManagerId: null });
    expect(decisionStepFor({ id: 'admin', roles: ['Admin'] }, orphan)).toBe('MANAGER');
  });

  it('gives the finance step to Finance', () => {
    const pending = report({ status: 'PENDING_FINANCE' });
    expect(decisionStepFor({ id: 'fin', roles: ['Finance'] }, pending)).toBe('FINANCE');
    expect(decisionStepFor({ id: 'manager', roles: ['Manager'] }, pending)).toBeNull();
  });

  it('never lets anyone decide or reimburse their own report', () => {
    const own = { id: 'employee', roles: ['Employee', 'Manager', 'Finance', 'Admin'] as const };
    expect(decisionStepFor(own, report({ submitterManagerId: 'employee' }))).toBeNull();
    expect(decisionStepFor(own, report({ status: 'PENDING_FINANCE' }))).toBeNull();
    expect(canReimburse(own, report({ status: 'APPROVED' }))).toBe(false);
  });

  it('lets Finance reimburse approved reports only', () => {
    const fin = { id: 'fin', roles: ['Finance'] as const };
    expect(canReimburse(fin, report({ status: 'APPROVED' }))).toBe(true);
    expect(canReimburse(fin, report({ status: 'PENDING_FINANCE' }))).toBe(false);
  });
});
