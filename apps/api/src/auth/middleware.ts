import type { RequestHandler } from 'express';
import { hasAnyRole, type Role } from '@ledgerly/shared';
import { forbidden, unauthorized } from '../errors.ts';
import type { UserStore } from '../users/userStore.ts';
import type { VerifyAccessToken } from './tokenVerifier.ts';

export interface AuthUser {
  id: string;
  entraObjectId: string;
  name: string;
  email: string;
  roles: Role[];
}

declare module 'express-serve-static-core' {
  interface Request {
    // Set by `authenticate`; present on every route mounted behind it.
    user?: AuthUser;
  }
}

// Validates the Entra access token, then loads (or creates) the matching Ledgerly user.
export function authenticate(verify: VerifyAccessToken, users: UserStore): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();

    let identity;
    try {
      identity = await verify(header.slice('Bearer '.length));
    } catch (err) {
      req.log.warn({ reason: err instanceof Error ? err.message : 'unknown' }, 'token rejected');
      throw unauthorized('Invalid or expired access token');
    }

    if (identity.roles.length === 0) {
      throw forbidden('No Ledgerly role is assigned to this account');
    }

    req.user = await users.syncFromIdentity(identity);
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
