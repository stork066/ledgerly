import { AlertTriangle, Bot, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { AI_VERDICT_LABELS, type AiFlag, type AiReview, type AiVerdict } from '@ledgerly/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const VERDICT_STYLES: Record<AiVerdict, string> = {
  APPROVE: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  REVIEW: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  REJECT_RECOMMENDED: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
};

const SEVERITY_STYLES: Record<AiFlag['severity'], string> = {
  low: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200',
  medium:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  high: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
};

export function riskTone(score: number): string {
  if (score >= 60) return 'text-red-700 dark:text-red-400';
  if (score > 30) return 'text-amber-700 dark:text-amber-400';
  return 'text-emerald-700 dark:text-emerald-400';
}

export function VerdictBadge({ verdict }: { verdict: AiVerdict }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        VERDICT_STYLES[verdict],
      )}
    >
      {AI_VERDICT_LABELS[verdict]}
    </span>
  );
}

export function FlagList({ flags, className }: { flags: AiFlag[]; className?: string }) {
  if (flags.length === 0) return null;
  return (
    <ul className={cn('flex flex-col gap-1.5', className)}>
      {flags.map((flag, index) => (
        <li
          key={`${flag.code}-${index}`}
          className={cn(
            'flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs',
            SEVERITY_STYLES[flag.severity],
          )}
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold capitalize">{flag.severity}:</span> {flag.reason}
          </span>
        </li>
      ))}
    </ul>
  );
}

// The AI's recommendation. Humans decide; this card only informs them.
export function AiReviewCard({
  review,
  autoApproved,
}: {
  review: AiReview | null;
  // Approved by policy with no human step (small, clean, low risk).
  autoApproved: boolean;
}) {
  if (!review) return null;

  if (review.status === 'PENDING') {
    return (
      <Card className="border-violet-200 dark:border-violet-900">
        <CardContent className="flex items-center gap-3">
          <Loader2 className="size-5 animate-spin text-violet-600" aria-hidden="true" />
          <div>
            <p className="font-medium">AI review in progress</p>
            <p className="text-sm text-muted-foreground">
              The review agent is checking each expense against the travel and expense policy. This
              usually takes under a minute.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (review.status === 'UNAVAILABLE') {
    return (
      <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        <ShieldAlert aria-hidden="true" />
        <AlertTitle>AI review unavailable</AlertTitle>
        <AlertDescription className="text-amber-900/90 dark:text-amber-200/90">
          The automated review did not complete, so this report was routed to the manager for a full
          manual review. Nothing was approved automatically.
        </AlertDescription>
      </Alert>
    );
  }

  const reportFlags = review.flags.filter((flag) => flag.lineItemId === null);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="flex size-9 items-center justify-center rounded-full bg-violet-100 dark:bg-violet-950">
            <Bot className="size-5 text-violet-700 dark:text-violet-300" aria-hidden="true" />
          </span>
          <div>
            <CardTitle className="flex items-center gap-2">
              AI review <VerdictBadge verdict={review.verdict ?? 'REVIEW'} />
            </CardTitle>
            <CardDescription className="mt-1">
              {review.flags.length === 0
                ? 'No policy issues found.'
                : `${review.flags.length} ${review.flags.length === 1 ? 'issue' : 'issues'} flagged. The AI recommends; people decide.`}
            </CardDescription>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Risk score
          </p>
          <p className={cn('text-2xl font-semibold tabular-nums', riskTone(review.riskScore ?? 0))}>
            {review.riskScore ?? '-'}
            <span className="text-sm font-normal text-muted-foreground">/100</span>
          </p>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {review.summary && (
          <p className="text-sm whitespace-pre-wrap text-foreground/90">{review.summary}</p>
        )}
        <FlagList flags={reportFlags} />
        {autoApproved && (
          <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Low risk and under the auto-approve threshold: sent straight to Finance.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
