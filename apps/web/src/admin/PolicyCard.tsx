import { useState } from 'react';
import { toast } from 'sonner';
import {
  centsToInput,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  parseMoneyToCents,
  type ExpenseCategory,
  type Policy,
} from '@ledgerly/shared';
import { Field } from '@/components/Field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiRequestError } from '@/lib/api';
import { usePolicy, useSavePolicy } from '@/admin/adminApi';

type Draft = {
  autoApprove: string;
  maxRisk: string;
  finance: string;
  limits: Record<ExpenseCategory, string>;
};

const toDraft = (p: Policy): Draft => ({
  autoApprove: centsToInput(p.autoApproveThresholdCents),
  maxRisk: String(p.autoApproveMaxRiskScore),
  finance: centsToInput(p.financeThresholdCents),
  limits: Object.fromEntries(
    EXPENSE_CATEGORIES.map((c) => {
      const limit = p.categoryLimitsCents[c];
      return [c, limit == null ? '' : centsToInput(limit)];
    }),
  ) as Record<ExpenseCategory, string>,
});

// Mounted only once the policy has loaded, so its initial state is the saved policy.
function PolicyForm({ policy }: { policy: Policy }) {
  const [draft, setDraft] = useState(() => toDraft(policy));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSavePolicy();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    const autoApprove = parseMoneyToCents(draft.autoApprove);
    const finance = parseMoneyToCents(draft.finance);
    const maxRisk = Number(draft.maxRisk);
    if (autoApprove === null) next.autoApprove = 'Enter an amount';
    if (finance === null) next.finance = 'Enter an amount';
    if (!Number.isInteger(maxRisk) || maxRisk < 0 || maxRisk > 100) next.maxRisk = '0 to 100';
    if (autoApprove !== null && finance !== null && autoApprove > finance) {
      next.autoApprove = 'Cannot be above the finance threshold';
    }
    const limits: Partial<Record<ExpenseCategory, number | null>> = {};
    for (const category of EXPENSE_CATEGORIES) {
      const text = draft.limits[category].trim();
      const cents = text === '' ? null : parseMoneyToCents(text);
      if (text !== '' && !cents) next[category] = 'Enter an amount or leave empty';
      limits[category] = cents;
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || autoApprove === null || finance === null) return;

    try {
      const saved = await save.mutateAsync({
        autoApproveThresholdCents: autoApprove,
        autoApproveMaxRiskScore: maxRisk,
        financeThresholdCents: finance,
        categoryLimitsCents: limits,
      });
      setDraft(toDraft(saved));
      toast.success('Policy saved. It applies to the next submission.');
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Could not save the policy');
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Auto-approve up to ($)"
          inputMode="decimal"
          value={draft.autoApprove}
          onChange={(e) => setDraft({ ...draft, autoApprove: e.target.value })}
          error={errors.autoApprove}
          hint="Clean, low-risk reports at or under this go straight to Finance"
        />
        <Field
          label="Max AI risk score to auto-approve"
          inputMode="numeric"
          value={draft.maxRisk}
          onChange={(e) => setDraft({ ...draft, maxRisk: e.target.value })}
          error={errors.maxRisk}
          hint="0 to 100"
        />
        <Field
          label="Finance approval over ($)"
          inputMode="decimal"
          value={draft.finance}
          onChange={(e) => setDraft({ ...draft, finance: e.target.value })}
          error={errors.finance}
          hint="Manager-approved reports above this also need Finance"
        />
      </div>
      <div>
        <p className="text-sm font-medium">Per-expense limits by category ($)</p>
        <p className="mb-3 text-xs text-muted-foreground">
          Sent to the AI reviewer, which flags any expense above its category limit. Leave empty for
          no extra limit.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {EXPENSE_CATEGORIES.map((category) => (
            <Field
              key={category}
              label={EXPENSE_CATEGORY_LABELS[category]}
              inputMode="decimal"
              placeholder="No limit"
              value={draft.limits[category]}
              onChange={(e) =>
                setDraft({ ...draft, limits: { ...draft.limits, [category]: e.target.value } })
              }
              error={errors[category]}
            />
          ))}
        </div>
      </div>
      <div>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving...' : 'Save policy'}
        </Button>
      </div>
    </form>
  );
}

export function PolicyCard() {
  const { data: policy, isPending, error } = usePolicy();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Policy</CardTitle>
        <CardDescription>
          Routing thresholds and category limits. The API enforces these; the AI only recommends.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">Could not load the policy.</p>
        ) : isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <PolicyForm policy={policy} />
        )}
      </CardContent>
    </Card>
  );
}
