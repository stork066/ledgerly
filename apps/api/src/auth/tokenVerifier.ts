import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { roleSchema, type Role } from '@ledgerly/shared';

// The delegated scope the SPA requests. App-only tokens carry no `scp` claim and are rejected.
export const REQUIRED_SCOPE = 'access_as_user';

export interface VerifiedIdentity {
  entraObjectId: string;
  name: string;
  email: string;
  roles: Role[];
}

export type VerifyAccessToken = (token: string) => Promise<VerifiedIdentity>;

export interface TokenVerifierOptions {
  tenantId: string;
  // Application (client) ID of the Ledgerly API app registration.
  audience: string;
  // Signing keys; defaults to the tenant's JWKS endpoint. Tests inject a local key set.
  keys?: JWTVerifyGetKey;
}

const claimsSchema = z.object({
  oid: z.uuid(),
  scp: z.string(),
  name: z.string().max(256).optional(),
  preferred_username: z.string().max(320).optional(),
  email: z.string().max(320).optional(),
  roles: z.array(z.string()).default([]),
});

export function createTokenVerifier(options: TokenVerifierOptions): VerifyAccessToken {
  const authority = `https://login.microsoftonline.com/${options.tenantId}`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`));

  return async (token) => {
    // Checks the RS256 signature against the tenant's keys, plus issuer, audience and expiry.
    const { payload } = await jwtVerify(token, keys, {
      issuer: `${authority}/v2.0`,
      audience: options.audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp'],
    });

    const claims = claimsSchema.parse(payload);
    if (!claims.scp.split(' ').includes(REQUIRED_SCOPE)) {
      throw new Error(`token is missing the ${REQUIRED_SCOPE} scope`);
    }

    const email = claims.email ?? claims.preferred_username ?? '';
    return {
      entraObjectId: claims.oid,
      name: claims.name ?? (email || 'Unknown user'),
      email,
      // Unknown role values are dropped, never trusted.
      roles: claims.roles.filter((role): role is Role => roleSchema.safeParse(role).success),
    };
  };
}
