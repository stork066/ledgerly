import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ROLES, type AdminUser, type Role } from '@ledgerly/shared';
import { Field } from '@/components/Field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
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
import { ApiRequestError } from '@/lib/api';
import { useAdminUsers, useUpdateUser } from '@/admin/adminApi';

const NO_MANAGER = 'none';

// Mounted fresh each time the dialog opens, so it always starts from the saved values.
function EditUserForm({
  user,
  users,
  onDone,
}: {
  user: AdminUser;
  users: AdminUser[];
  onDone: () => void;
}) {
  const [roles, setRoles] = useState<Role[]>(user.roles);
  const [managerId, setManagerId] = useState(user.manager?.id ?? NO_MANAGER);
  const [department, setDepartment] = useState(user.department ?? '');
  const update = useUpdateUser();
  const managers = users.filter((u) => u.id !== user.id && u.roles.includes('Manager'));

  async function save() {
    try {
      await update.mutateAsync({
        id: user.id,
        body: { roles, managerId: managerId === NO_MANAGER ? null : managerId, department },
      });
      toast.success(`Saved ${user.name}`);
      onDone();
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Could not save the changes');
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{user.name}</DialogTitle>
        <DialogDescription>{user.email}</DialogDescription>
      </DialogHeader>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Roles</legend>
        {ROLES.map((role) => (
          <div key={role} className="flex items-center gap-2">
            <Checkbox
              id={`role-${role}`}
              checked={roles.includes(role)}
              onCheckedChange={(checked) =>
                setRoles(checked ? [...roles, role] : roles.filter((r) => r !== role))
              }
            />
            <Label htmlFor={`role-${role}`} className="font-normal">
              {role}
            </Label>
          </div>
        ))}
      </fieldset>
      <div className="flex flex-col gap-2">
        <Label htmlFor="manager">Manager</Label>
        <Select value={managerId} onValueChange={setManagerId}>
          <SelectTrigger id="manager" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_MANAGER}>No manager (an Admin approves)</SelectItem>
            {managers.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Field
        label="Department"
        value={department}
        maxLength={80}
        onChange={(e) => setDepartment(e.target.value)}
      />
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={() => void save()} disabled={update.isPending || roles.length === 0}>
          {update.isPending ? 'Saving...' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}

export function UsersCard() {
  const { data: users, isPending, error } = useAdminUsers();
  const [editing, setEditing] = useState<AdminUser | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>People</CardTitle>
        <CardDescription>
          Assign roles and managers. Changes apply on the person&apos;s next request.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">Could not load people.</p>
        ) : isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="hidden md:table-cell">Email</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead className="hidden sm:table-cell">Manager</TableHead>
                <TableHead className="hidden lg:table-cell">Department</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell className="font-medium">{user.name}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {user.email}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      {user.roles.map((role) => (
                        <Badge key={role} variant="secondary">
                          {role}
                        </Badge>
                      ))}
                    </span>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {user.manager?.name ?? '-'}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">{user.department ?? '-'}</TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${user.name}`}
                      onClick={() => setEditing(user)}
                    >
                      <Pencil />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          {editing && users && (
            <EditUserForm user={editing} users={users} onDone={() => setEditing(null)} />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
