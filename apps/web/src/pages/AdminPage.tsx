import { PolicyCard } from '@/admin/PolicyCard';
import { UsersCard } from '@/admin/UsersCard';

export function AdminPage() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Policy rules, roles and reporting lines. Every change is recorded in the audit log.
        </p>
      </div>
      <PolicyCard />
      <UsersCard />
    </div>
  );
}
