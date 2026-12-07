import { ClipboardCheck, FileText, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  formatCents,
  formatReportNumber,
  hasAnyRole,
  type ReportStatus,
  type ReportSummary,
} from '@ledgerly/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useMe } from '@/hooks/useMe';
import { useReports } from '@/reports/reportsApi';
import { StatusBadge } from '@/reports/StatusBadge';

const IN_REVIEW: ReportStatus[] = ['SUBMITTED', 'AI_REVIEW', 'PENDING_MANAGER', 'PENDING_FINANCE'];

const FILTERS: { value: string; label: string; statuses?: ReportStatus[] }[] = [
  { value: 'all', label: 'All reports' },
  { value: 'draft', label: 'Drafts', statuses: ['DRAFT'] },
  { value: 'review', label: 'In review', statuses: IN_REVIEW },
  { value: 'returned', label: 'Returned', statuses: ['RETURNED'] },
  { value: 'approved', label: 'Approved', statuses: ['APPROVED'] },
  { value: 'reimbursed', label: 'Reimbursed', statuses: ['REIMBURSED'] },
  { value: 'rejected', label: 'Rejected', statuses: ['REJECTED'] },
];

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function sumTotals(reports: ReportSummary[]) {
  return reports.reduce((sum, report) => sum + report.totalCents, 0);
}

function StatTile({ label, count, cents }: { label: string; count: number; cents?: number }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="px-4">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{count}</p>
        {cents !== undefined && (
          <p className="text-xs text-muted-foreground tabular-nums">{formatCents(cents)}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function DashboardPage() {
  const { data: me, isPending: mePending } = useMe();
  const { data: reports, isPending, error, refetch } = useReports();
  const isApprover = Boolean(me && hasAnyRole(me.roles, ['Manager', 'Admin']));
  const { data: waiting } = useReports('approvals', { enabled: isApprover });
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const visible = useMemo(() => {
    const statuses = FILTERS.find((f) => f.value === filter)?.statuses;
    const needle = query.trim().toLowerCase();
    return (reports ?? []).filter(
      (report) =>
        (!statuses || statuses.includes(report.status)) &&
        (!needle ||
          report.title.toLowerCase().includes(needle) ||
          formatReportNumber(report.reportNumber).toLowerCase().includes(needle)),
    );
  }, [reports, filter, query]);

  const byStatus = (statuses: ReportStatus[]) =>
    (reports ?? []).filter((report) => statuses.includes(report.status));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {mePending ? (
            <Skeleton className="h-8 w-64" />
          ) : (
            <h1 className="text-2xl font-semibold tracking-tight">
              Welcome back, {me?.name.split(' ')[0]}
            </h1>
          )}
          <p className="mt-1 text-sm text-muted-foreground">
            Your expense reports and their review status.
          </p>
        </div>
        <Button asChild>
          <Link to="/reports/new">
            <Plus /> New report
          </Link>
        </Button>
      </div>

      {waiting && waiting.length > 0 && (
        <Link
          to="/approvals"
          className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          <ClipboardCheck className="size-5 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-medium">
              {waiting.length} {waiting.length === 1 ? 'report is' : 'reports are'} waiting for your
              approval.
            </span>{' '}
            Review them now.
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {isPending ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)
        ) : (
          <>
            <StatTile label="Drafts" count={byStatus(['DRAFT', 'RETURNED']).length} />
            <StatTile
              label="In review"
              count={byStatus(IN_REVIEW).length}
              cents={sumTotals(byStatus(IN_REVIEW))}
            />
            <StatTile
              label="Approved"
              count={byStatus(['APPROVED']).length}
              cents={sumTotals(byStatus(['APPROVED']))}
            />
            <StatTile
              label="Reimbursed"
              count={byStatus(['REIMBURSED']).length}
              cents={sumTotals(byStatus(['REIMBURSED']))}
            />
          </>
        )}
      </div>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Expense reports</CardTitle>
            <CardDescription>Drafts, submissions, and reimbursements.</CardDescription>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search
                className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search reports"
                aria-label="Search reports"
                className="pl-8"
              />
            </div>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-36" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FILTERS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load your reports</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-2">
                <p>Please try again in a moment.</p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          ) : isPending ? (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : reports.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                <FileText className="size-5 text-muted-foreground" aria-hidden="true" />
              </span>
              <div>
                <p className="font-medium">No expense reports yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Create a report, add your expenses, and upload the receipts.
                </p>
              </div>
              <Button asChild size="sm">
                <Link to="/reports/new">
                  <Plus /> New report
                </Link>
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No reports match this filter.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden sm:table-cell">Report</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Items</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="hidden md:table-cell">Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((report) => (
                  <TableRow
                    key={report.id}
                    className="cursor-pointer"
                    onClick={() => void navigate(`/reports/${report.id}`)}
                  >
                    <TableCell className="hidden font-mono text-xs sm:table-cell">
                      {formatReportNumber(report.reportNumber)}
                    </TableCell>
                    <TableCell className="max-w-64 truncate font-medium">
                      <Link
                        to={`/reports/${report.id}`}
                        className="underline-offset-4 hover:underline"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {report.title}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={report.status} />
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">
                      {report.lineItemCount}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCents(report.totalCents, report.currency)}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {dateFormat.format(new Date(report.updatedAt))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
