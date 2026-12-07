import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatCents, type ReportStatus } from '@ledgerly/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiDownload } from '@/lib/api';
import { QueueTable } from '@/reports/QueueTable';
import { useReports } from '@/reports/reportsApi';

const VIEWS: { value: ReportStatus; label: string; empty: string }[] = [
  { value: 'APPROVED', label: 'Ready to reimburse', empty: 'No approved reports are waiting.' },
  {
    value: 'PENDING_FINANCE',
    label: 'Needs Finance approval',
    empty: 'No reports over the finance threshold are waiting.',
  },
  { value: 'REIMBURSED', label: 'Reimbursed', empty: 'Nothing has been reimbursed yet.' },
];

export function FinancePage() {
  const { data, isPending, error, refetch } = useReports('finance');
  const [view, setView] = useState<ReportStatus>('APPROVED');
  const current = VIEWS.find((v) => v.value === view) ?? VIEWS[0];
  const rows = data?.filter((report) => report.status === view);
  const count = (status: ReportStatus) => data?.filter((r) => r.status === status) ?? [];
  const [downloading, setDownloading] = useState(false);

  async function exportCsv() {
    setDownloading(true);
    try {
      await apiDownload(`/api/exports/reports.csv?status=${view}`, 'ledgerly-expenses.csv');
    } catch {
      toast.error('Could not export the CSV. Please try again.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Finance</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Approve large reports, then reimburse approved ones.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {VIEWS.map((v) => (
          <Card key={v.value} className="gap-1 py-4">
            <CardContent className="px-4">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {v.label}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{count(v.value).length}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatCents(count(v.value).reduce((sum, r) => sum + r.totalCents, 0))}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>{current?.label}</CardTitle>
            <CardDescription>Open a report to approve it or mark it reimbursed.</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void exportCsv()} disabled={downloading}>
              <Download /> {downloading ? 'Exporting...' : 'Export CSV'}
            </Button>
            <Select value={view} onValueChange={(value) => setView(value as ReportStatus)}>
              <SelectTrigger className="w-56" aria-label="Choose a queue">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIEWS.map((v) => (
                  <SelectItem key={v.value} value={v.value}>
                    {v.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <QueueTable
            reports={rows}
            isPending={isPending}
            error={error}
            onRetry={() => void refetch()}
            emptyTitle="Nothing here"
            emptyText={current?.empty ?? ''}
          />
        </CardContent>
      </Card>
    </div>
  );
}
