import { z } from 'zod';
import { MAX_AMOUNT_CENTS } from './money.ts';
import { expenseCategorySchema } from './reports.ts';
import { roleSchema } from './roles.ts';

// Admin screens: people (roles, managers) and the policy table.

export const adminUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  department: z.string().nullable(),
  roles: z.array(roleSchema),
  manager: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUserListSchema = z.object({ users: z.array(adminUserSchema) });

export const updateUserRequestSchema = z.object({
  roles: z
    .array(roleSchema)
    .min(1, 'Give at least one role')
    .transform((roles) => [...new Set(roles)]),
  managerId: z.uuid().nullable(),
  department: z
    .string()
    .trim()
    .max(80)
    .transform((value) => value || null)
    .nullable(),
});
export type UpdateUserRequest = z.input<typeof updateUserRequestSchema>;

const cents = z.int().min(0).max(MAX_AMOUNT_CENTS);

export const policySchema = z.object({
  // Reports at or under this total can be approved by policy when the AI review is clean.
  autoApproveThresholdCents: cents,
  autoApproveMaxRiskScore: z.int().min(0).max(100),
  // Manager-approved reports over this total also need Finance.
  financeThresholdCents: cents,
  // Per-line-item limit for each category, sent to the AI reviewer. Null means no extra limit.
  categoryLimitsCents: z.record(expenseCategorySchema, cents.positive().nullable()),
});
export type Policy = z.infer<typeof policySchema>;

export const updatePolicyRequestSchema = policySchema
  .extend({
    categoryLimitsCents: z.partialRecord(expenseCategorySchema, cents.positive().nullable()),
  })
  .refine((p) => p.autoApproveThresholdCents <= p.financeThresholdCents, {
    message: 'The auto-approve threshold cannot be above the finance threshold',
    path: ['autoApproveThresholdCents'],
  });
export type UpdatePolicyRequest = z.input<typeof updatePolicyRequestSchema>;
