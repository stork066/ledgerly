import { randomUUID } from 'node:crypto';
import express from 'express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { pino } from 'pino';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { meResponseSchema } from '@ledgerly/shared';
import { createApp } from './app.ts';
import { authenticate, requireRole } from './auth/middleware.ts';
import { createTokenVerifier, type VerifyAccessToken } from './auth/tokenVerifier.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { requestContext } from './middleware/requestContext.ts';
import { createInMemoryUserStore } from './testing/inMemoryUserStore.ts';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const API_CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;
const WEB_ORIGIN = 'https://ledgerly.example';
const logger = pino({ level: 'silent' });

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let signingKey: Key;
let attackerKey: Key;
let verifyAccessToken: VerifyAccessToken;

// Signs a token shaped like an Entra v2 access token. Tests override one thing at a time.
async function signToken(
  overrides: JWTPayload = {},
  options: { key?: Key; issuer?: string; audience?: string; expiresIn?: string } = {},
) {
  return new SignJWT({
    oid: randomUUID(),
    name: 'Dana Employee',
    preferred_username: 'dana@ledgerly.example',
    scp: 'access_as_user',
    roles: ['Employee'],
    ...overrides,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? API_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m')
    .sign(options.key ?? signingKey);
}

function buildApp(checkDb: () => Promise<unknown> = async () => undefined) {
  return createApp({
    logger,
    version: 'test',
    webOrigins: [WEB_ORIGIN],
    verifyAccessToken,
    users: createInMemoryUserStore(),
    checkDb,
  });
}

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  signingKey = pair.privateKey;
  attackerKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-key', alg: 'RS256' };
  verifyAccessToken = createTokenVerifier({
    tenantId: TENANT_ID,
    audience: API_CLIENT_ID,
    keys: createLocalJWKSet({ keys: [jwk] }),
  });
});

describe('health endpoints', () => {
  it('answers /healthz without authentication', async () => {
    const res = await request(buildApp()).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: 'test' });
  });

  it('reports 503 on /readyz when the database is unreachable', async () => {
    const app = buildApp(async () => {
      throw new Error('connection refused');
    });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('unavailable');
  });
});

describe('authentication on /api', () => {
  it('rejects a request with no token', async () => {
    const res = await request(buildApp()).get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
    expect(res.body.error.correlationId).toBe(res.headers['x-correlation-id']);
  });

  it.each([
    ['a malformed token', async () => 'not-a-jwt'],
    ['a token signed by an unknown key', () => signToken({}, { key: attackerKey })],
    ['a token for a different audience', () => signToken({}, { audience: randomUUID() })],
    [
      'a token from a different tenant',
      () => signToken({}, { issuer: `https://login.microsoftonline.com/${randomUUID()}/v2.0` }),
    ],
    ['an expired token', () => signToken({}, { expiresIn: '-1m' })],
    ['an app-only token without the delegated scope', () => signToken({ scp: undefined })],
    ['a token with the wrong scope', () => signToken({ scp: 'User.Read' })],
  ])('rejects %s', async (_label, makeToken) => {
    const res = await request(buildApp())
      .get('/api/me')
      .set('Authorization', `Bearer ${await makeToken()}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('rejects a valid user who has no app role', async () => {
    const res = await request(buildApp())
      .get('/api/me')
      .set('Authorization', `Bearer ${await signToken({ roles: [] })}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('returns the profile for a valid token and ignores unknown roles', async () => {
    const token = await signToken({ roles: ['Manager', 'SuperAdmin', 'Employee'] });
    const res = await request(buildApp()).get('/api/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const me = meResponseSchema.parse(res.body);
    expect(me.name).toBe('Dana Employee');
    expect(me.email).toBe('dana@ledgerly.example');
    expect(me.roles).toEqual(['Manager', 'Employee']);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('returns 404 in the standard error shape for unknown routes', async () => {
    const res = await request(buildApp()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});

describe('requireRole', () => {
  function buildRoleApp() {
    const app = express();
    app.use(requestContext(logger));
    app.get(
      '/finance-only',
      authenticate(verifyAccessToken, createInMemoryUserStore()),
      requireRole('Finance', 'Admin'),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);
    return app;
  }

  it('blocks a user without an allowed role', async () => {
    const token = await signToken({ roles: ['Employee', 'Manager'] });
    const res = await request(buildRoleApp())
      .get('/finance-only')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('allows a user with one of the allowed roles', async () => {
    const token = await signToken({ roles: ['Finance'] });
    const res = await request(buildRoleApp())
      .get('/finance-only')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });
});

describe('CORS', () => {
  it('allows the configured web origin', async () => {
    const res = await request(buildApp())
      .options('/api/me')
      .set('Origin', WEB_ORIGIN)
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
  });

  it('does not allow other origins', async () => {
    const res = await request(buildApp())
      .options('/api/me')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
