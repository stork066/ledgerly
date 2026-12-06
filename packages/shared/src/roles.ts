import { z } from 'zod';

// Values match the Entra ID app role values exactly, so the `roles` token claim needs no mapping.
export const ROLES = ['Employee', 'Manager', 'Finance', 'Admin'] as const;

export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export function hasAnyRole(userRoles: readonly Role[], allowed: readonly Role[]): boolean {
  return allowed.some((role) => userRoles.includes(role));
}
