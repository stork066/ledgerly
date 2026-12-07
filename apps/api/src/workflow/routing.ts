import type { AiFlag, AiVerdict, ApprovalStep } from '@ledgerly/shared';

// Routing rules. Pure functions: the AI result is one input, the thresholds come from the policy
// table, and nothing a submitter or the AI writes can change the thresholds themselves.

export interface RoutingPolicy {
  autoApproveThresholdCents: number;
  autoApproveMaxRiskScore: number;
  financeThresholdCents: number;
}

export type AiOutcome =
  | { status: 'COMPLETED'; riskScore: number; verdict: AiVerdict; flags: AiFlag[] }
  | { status: 'UNAVAILABLE' };

export type RoutedStatus = 'APPROVED' | 'PENDING_MANAGER';

export interface RoutingDecision {
  status: RoutedStatus;
  reason: string;
}

// After the AI review: a small, clean, low-risk report is approved by policy and goes straight to
// Finance for reimbursement. Everything else waits for the manager.
export function routeAfterAiReview(
  totalCents: number,
  ai: AiOutcome,
  policy: RoutingPolicy,
): RoutingDecision {
  if (ai.status === 'UNAVAILABLE') {
    return { status: 'PENDING_MANAGER', reason: 'AI review unavailable' };
  }
  if (ai.verdict !== 'APPROVE') {
    return { status: 'PENDING_MANAGER', reason: 'AI did not recommend approval' };
  }
  if (ai.riskScore > policy.autoApproveMaxRiskScore) {
    return { status: 'PENDING_MANAGER', reason: 'Risk score above the auto-approve limit' };
  }
  if (ai.flags.some((flag) => flag.severity !== 'low')) {
    return { status: 'PENDING_MANAGER', reason: 'AI flagged a policy issue' };
  }
  if (totalCents > policy.autoApproveThresholdCents || totalCents > policy.financeThresholdCents) {
    return { status: 'PENDING_MANAGER', reason: 'Total above the auto-approve threshold' };
  }
  return { status: 'APPROVED', reason: 'Low risk and under the auto-approve threshold' };
}

// After a human approves: large reports need a second approval from Finance.
export function statusAfterApproval(
  step: ApprovalStep,
  totalCents: number,
  policy: RoutingPolicy,
): 'APPROVED' | 'PENDING_FINANCE' {
  if (step === 'MANAGER' && totalCents > policy.financeThresholdCents) return 'PENDING_FINANCE';
  return 'APPROVED';
}
