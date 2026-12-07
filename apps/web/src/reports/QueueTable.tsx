import { Inbox } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { formatCents, formatReportNumber, type ReportSummary } from '@ledgerly/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { riskTone, VerdictBadge } from '@/reports/AiReview';
import { StatusBadge } from '@/reports/StatusBadge';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

function AiCell({ ai }: { ai: ReportSummary['ai'] }) {
  if (!ai) return <span className="text-xs text-muted-foreground">-</span>;
  if (ai.status === 'PENDING') return <span className="text-xs text-violet-700">Reviewing</span>;
  if (ai.status === 'UNAVAILABLE') {
    return <span className="text-xs font-medium text-amber-700">Unavailable</span>;
  }
  return (
    <span className="flex items-center gap-2">
      <span className={cn('font-semibold tabular-nums', riskTone(ai.riskScore ?? 0))}>
        {ai.riskScore}
      </span>
      {ai.verdict && <VerdictBadge verdict={ai.verdict} />}
    </span>
  );
}

// Reports waiting on someone other than the submitter: who sent it, how much, and what the AI said.
export function QueueTable({
  reports,
  isPending,
  error,
  onRetry,
  emptyTitle,
  emptyText,
}: {
  reports: ReportSummary[] | undefined;
  isPending: boolean;
  error: Error | null;
  onRetry: () => void;
  emptyTitle: string;
  emptyText: string;
}) {
  const navigate = useNavigate();

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load this queue</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-2">
          <p>Please try again in a moment.</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (isPending || !reports) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (reports.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-muted">
          <Inbox className="size-5 text-muted-foreground" aria-hidden="true" />
        </span>
        <div>
          <p className="font-medium">{emptyTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{emptyText}</p>
        </div>
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="hidden sm:table-cell">Report</TableHead>
          <TableHead>Submitter</TableHead>
          <TableHead>Title</TableHead>
          <TableHead>AI risk</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="hidden md:table-cell">Submitted</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reports.map((report) => (
          <TableRow
            key={report.id}
            className="cursor-pointer"
            onClick={() => void navigate(`/reports/${report.id}`)}
          >
            <TableCell className="hidden font-mono text-xs sm:table-cell">
              {formatReportNumber(report.reportNumber)}
            </TableCell>
            <TableCell className="whitespace-nowrap">{report.submitter.name}</TableCell>
            <TableCell className="max-w-56 truncate font-medium">
              <Link
                to={`/reports/${report.id}`}
                className="underline-offset-4 hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                {report.title}
              </Link>
            </TableCell>
            <TableCell>
              <AiCell ai={report.ai} />
            </TableCell>
            <TableCell>
              <StatusBadge status={report.status} />
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatCents(report.totalCents, report.currency)}
            </TableCell>
            <TableCell className="hidden text-muted-foreground md:table-cell">
              {report.submittedAt ? dateFormat.format(new Date(report.submittedAt)) : '-'}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
