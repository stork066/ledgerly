import { FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/hooks/useMe';

function ProfileField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

export function DashboardPage() {
  const { data: me, isPending } = useMe();

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div>
        {isPending ? (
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

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Expense reports</CardTitle>
            <CardDescription>Drafts, submissions, and reimbursements.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                <FileText className="size-5 text-muted-foreground" aria-hidden="true" />
              </span>
              <div>
                <p className="font-medium">No expense reports yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Creating reports, line items, and receipt upload arrive in the next milestone.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Your account</CardTitle>
            <CardDescription>Your Ledgerly profile and roles.</CardDescription>
          </CardHeader>
          <CardContent>
            {isPending || !me ? (
              <div className="flex flex-col gap-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-52" />
                <Skeleton className="h-4 w-32" />
              </div>
            ) : (
              <dl className="flex flex-col gap-4">
                <ProfileField label="Name">{me.name}</ProfileField>
                <ProfileField label="Email">
                  <span className="break-all">{me.email || 'Not provided'}</span>
                </ProfileField>
                <ProfileField label="Manager">{me.manager?.name ?? 'Not assigned'}</ProfileField>
                <ProfileField label="Roles">
                  <span className="flex flex-wrap gap-1">
                    {me.roles.map((role) => (
                      <Badge key={role} variant="secondary">
                        {role}
                      </Badge>
                    ))}
                  </span>
                </ProfileField>
              </dl>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
