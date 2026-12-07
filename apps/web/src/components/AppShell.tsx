import { Banknote, ClipboardCheck, LayoutDashboard, LogOut, Settings } from 'lucide-react';
import { hasAnyRole, type Role } from '@ledgerly/shared';
import { NavLink, Outlet } from 'react-router';
import { signOut } from '@/auth/authApi';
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

// The server enforces the same roles; hiding links is only for a tidy UI.
const NAV_ITEMS: { to: string; label: string; icon: typeof LayoutDashboard; roles?: Role[] }[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/approvals', label: 'Approvals', icon: ClipboardCheck, roles: ['Manager', 'Admin'] },
  { to: '/finance', label: 'Finance', icon: Banknote, roles: ['Finance'] },
  { to: '/admin', label: 'Admin', icon: Settings, roles: ['Admin'] },
];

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
          <span className="text-xs font-normal text-muted-foreground">
            Manager: {me.manager?.name ?? 'Not assigned'}
          </span>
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
  return (
    <Alert variant="destructive" className="mx-auto max-w-xl">
      <AlertTitle>Could not load your profile</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <p>The Ledgerly service did not respond as expected. Please try again in a moment.</p>
        {error instanceof ApiRequestError && (
          <p className="font-mono text-xs">Reference: {error.correlationId}</p>
        )}
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function AppShell() {
  const { data: me, error, refetch } = useMe();
  const navItems = NAV_ITEMS.filter(
    (item) => !item.roles || (me && hasAnyRole(me.roles, item.roles)),
  );

  return (
    <div className="flex min-h-svh bg-muted/40">
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex h-14 items-center border-b px-4">
          <Logo />
        </div>
        <nav className="flex flex-col gap-1 p-3" aria-label="Main">
          {navItems.map(({ to, label, icon: Icon }) => (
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
          <div className="flex items-center gap-1 md:hidden">
            <Logo />
            {navItems.length > 1 && (
              <nav className="ml-2 flex gap-1" aria-label="Main (mobile)">
                {navItems.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end
                    aria-label={label}
                    className={({ isActive }) =>
                      cn(
                        'rounded-md p-2 text-muted-foreground hover:bg-muted',
                        isActive && 'bg-muted text-foreground',
                      )
                    }
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </NavLink>
                ))}
              </nav>
            )}
          </div>
          <UserMenu />
        </header>
        <main className="flex-1 p-4 md:p-8">
          {error ? <ProfileError error={error} onRetry={() => void refetch()} /> : <Outlet />}
        </main>
      </div>
    </div>
  );
}
