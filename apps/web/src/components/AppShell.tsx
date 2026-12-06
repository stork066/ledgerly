import { LayoutDashboard, LogOut } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { signOut } from '@/auth/msal';
import { Logo } from '@/components/Logo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/hooks/useMe';
import { ApiRequestError } from '@/lib/api';
import { cn } from '@/lib/utils';

// Role-specific links (approvals, finance, admin) are added as those screens ship.
const NAV_ITEMS = [{ to: '/', label: 'Dashboard', icon: LayoutDashboard }];

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function UserMenu() {
  const { data: me, isPending } = useMe();

  if (isPending) return <Skeleton className="size-8 rounded-full" />;
  if (!me) {
    return (
      <Button variant="ghost" size="sm" onClick={() => void signOut()}>
        <LogOut /> Sign out
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account menu">
          <Avatar className="size-8">
            <AvatarFallback>{initials(me.name)}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-1">
          <span className="font-medium text-foreground">{me.name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">{me.email}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {me.roles.map((role) => (
              <Badge key={role} variant="secondary">
                {role}
              </Badge>
            ))}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProfileError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const noRole = error instanceof ApiRequestError && error.status === 403;
  return (
    <Alert variant="destructive" className="mx-auto max-w-xl">
      <AlertTitle>
        {noRole ? 'No Ledgerly role assigned' : 'Could not load your profile'}
      </AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <p>
          {noRole
            ? 'Your account signed in, but an administrator has not given it a Ledgerly role yet.'
            : 'The Ledgerly service did not respond as expected. Please try again in a moment.'}
        </p>
        {error instanceof ApiRequestError && (
          <p className="font-mono text-xs">Reference: {error.correlationId}</p>
        )}
        {!noRole && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function AppShell() {
  const { error, refetch } = useMe();

  return (
    <div className="flex min-h-svh bg-muted/40">
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex h-14 items-center border-b px-4">
          <Logo />
        </div>
        <nav className="flex flex-col gap-1 p-3" aria-label="Main">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
                  isActive && 'bg-muted text-foreground',
                )
              }
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b bg-background px-4 md:justify-end md:px-6">
          <Logo className="md:hidden" />
          <UserMenu />
        </header>
        <main className="flex-1 p-4 md:p-8">
          {error ? <ProfileError error={error} onRetry={() => void refetch()} /> : <Outlet />}
        </main>
      </div>
    </div>
  );
}
