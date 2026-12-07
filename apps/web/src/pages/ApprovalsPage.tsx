import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueueTable } from '@/reports/QueueTable';
import { useReports } from '@/reports/reportsApi';

export function ApprovalsPage() {
  const { data, isPending, error, refetch } = useReports('approvals');

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Reports from your team waiting for your decision, with the AI review at a glance.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Waiting for you</CardTitle>
          <CardDescription>
            {data ? `${data.length} ${data.length === 1 ? 'report' : 'reports'}` : 'Loading...'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <QueueTable
            reports={data}
            isPending={isPending}
            error={error}
            onRetry={() => void refetch()}
            emptyTitle="You're all caught up"
            emptyText="Nothing is waiting for your approval right now."
          />
        </CardContent>
      </Card>
    </div>
  );
}
