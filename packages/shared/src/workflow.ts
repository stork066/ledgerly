import { z } from 'zod';

// Submission, AI review, approvals and the audit timeline.

export const AI_VERDICTS = ['APPROVE', 'REVIEW', 'REJECT_RECOMMENDED'] as const;
export const aiVerdictSchema = z.enum(AI_VERDICTS);
export type AiVerdict = z.infer<typeof aiVerdictSchema>;

export const AI_VERDICT_LABELS: Record<AiVerdict, string> = {
  APPROVE: 'Approve',
  REVIEW: 'Needs review',
  REJECT_RECOMMENDED: 'Reject recommended',
};

export const FLAG_SEVERITIES = ['low', 'medium', 'high'] as const;
export const flagSeveritySchema = z.enum(FLAG_SEVERITIES);
export type FlagSeverity = z.infer<typeof flagSeveritySchema>;

export const aiFlagSchema = z.object({
  // Null when the flag is about the whole report rather than one expense.
  lineItemId: z.uuid().nullable(),
  code: z.string(),
  severity: flagSeveritySchema,
  reason: z.string(),
});
export type AiFlag = z.infer<typeof aiFlagSchema>;

export const aiReviewSchema = z.object({
  attempt: z.int(),
  status: z.enum(['PENDING', 'COMPLETED', 'UNAVAILABLE']),
  riskScore: z.int().nullable(),
  verdict: aiVerdictSchema.nullable(),
  summary: z.string().nullable(),
  flags: z.array(aiFlagSchema),
  requestedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});
export type AiReview = z.infer<typeof aiReviewSchema>;

export const APPROVAL_STEPS = ['MANAGER', 'FINANCE'] as const;
export const approvalStepSchema = z.enum(APPROVAL_STEPS);
export type ApprovalStep = z.infer<typeof approvalStepSchema>;

export const approvalSchema = z.object({
  id: z.uuid(),
  step: approvalStepSchema,
  decision: z.enum(['APPROVED', 'REJECTED', 'RETURNED']),
  comment: z.string().nullable(),
  approver: z.object({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const timelineEventSchema = z.object({
  id: z.uuid(),
  action: z.string(),
  // Written by the server from the audit event; never raw user input except the comment.
  description: z.string(),
  comment: z.string().nullable(),
  // Null for the system and the AI reviewer.
  actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});
export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export const DECISIONS = ['APPROVE', 'REJECT', 'RETURN'] as const;

export const decisionRequestSchema = z
  .object({
    decision: z.enum(DECISIONS),
    comment: z.string().trim().max(1000).default(''),
  })
  .refine((input) => input.decision === 'APPROVE' || input.comment.length > 0, {
    message: 'Add a comment so the submitter knows what to change',
    path: ['comment'],
  });
export type DecisionRequest = z.input<typeof decisionRequestSchema>;

// Which list GET /api/reports returns.
export const REPORT_SCOPES = ['mine', 'approvals', 'finance'] as const;
export const reportScopeSchema = z.enum(REPORT_SCOPES);
export type ReportScope = z.infer<typeof reportScopeSchema>;
