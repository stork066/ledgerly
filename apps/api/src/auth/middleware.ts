import type { RequestHandler } from 'express';
import { hasAnyRole, type Role } from '@ledgerly/shared';
import { forbidden, unauthorized } from '../errors.ts';
import type { AuthService, AuthUser } from './authService.ts';

declare module 'express-serve-static-core' {
  interface Request {
    // Set by `authenticate`; present on every route mounted behind it.
    user?: AuthUser;
  }
}

// Requires `Authorization: Bearer <session token>` and loads the user it belongs to.
// Roles are read from the database on every request, so a role change applies immediately.
export function authenticate(auth: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();

    const user = await auth.authenticate(header.slice('Bearer '.length));
    if (!user) throw unauthorized('Your session has expired. Please sign in again.');

    req.user = user;
    next();
  };
}

// Use after `authenticate`. Passes when the user holds at least one of the allowed roles.
export function requireRole(...allowed: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!hasAnyRole(req.user.roles, allowed)) throw forbidden();
    next();
  };
}
