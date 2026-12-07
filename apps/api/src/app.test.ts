import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { meResponseSchema, ROLES, sessionResponseSchema } from '@ledgerly/shared';
import { AUTH_RATE_LIMIT, createApp } from './app.ts';
import {
  createAuthService,
  EMAIL_CODE_COOLDOWN_MS,
  EMAIL_CODE_TTL_MS,
  LOCKOUT_MS,
  SESSION_TTL_MS,
} from './auth/authService.ts';
import { authenticate, requireRole } from './auth/middleware.ts';
import type { EmailMessage } from './email/emailSender.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { requestContext } from './middleware/requestContext.ts';
import { createTestWorkflow } from './testing/fixtures.ts';
import { prisma, resetDb } from './testing/testDb.ts';

const WEB_ORIGIN = 'https://ledgerly.example';
const ADMIN_EMAIL = 'founder@ledgerly.example';
const EMAIL = 'dana@ledgerly.example';
const PASSWORD = 'correct horse battery staple';
const logger = pino({ level: 'silent' });

// One fresh app per test: its own rate-limit counters, outbox and controllable clock.
function setup(options: { emailFails?: boolean } = {}) {
  const outbox: EmailMessage[] = [];
  let offsetMs = 0;

  const auth = createAuthService({
    prisma,
    bootstrapAdminEmail: ADMIN_EMAIL,
    now: () => new Date(Date.now() + offsetMs),
    email: {
      async send(message) {
        if (options.emailFails) throw new Error('mail service down');
        outbox.push(message);
      },
    },
  });
  const app = createApp({
    logger,
    version: 'test',
    webOrigins: [WEB_ORIGIN],
    prisma,
    auth,
    checkDb: () => prisma.$queryRaw`SELECT 1`,
    workflow: createTestWorkflow().workflow,
  });

  const lastCode = () => {
    const code = /\b\d{6}\b/.exec(outbox.at(-1)?.text ?? '')?.[0];
    if (!code) throw new Error('no code email was sent');
    return code;
  };

  // Walks the two sign-up steps and returns the new session.
  async function register(email = EMAIL, password = PASSWORD) {
    await request(app).post('/api/auth/register/start').send({ email }).expect(202);
    const res = await request(app)
      .post('/api/auth/register/complete')
      .send({ email, code: lastCode(), name: 'Dana Employee', password })
      .expect(201);
    return sessionResponseSchema.parse(res.body);
  }

  return {
    app,
    auth,
    outbox,
    lastCode,
    register,
    login: (email = EMAIL, password = PASSWORD) =>
      request(app).post('/api/auth/login').send({ email, password }),
    advance: (ms: number) => {
      offsetMs += ms;
    },
  };
}

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('health endpoints', () => {
  it('answers /healthz and /readyz without authentication', async () => {
    const { app } = setup();
    expect((await request(app).get('/healthz')).body).toEqual({ status: 'ok', version: 'test' });
    expect((await request(app).get('/readyz')).status).toBe(200);
  });

  it('reports 503 on /readyz when the database is unreachable', async () => {
    const { auth } = setup();
    const app = createApp({
      logger,
      version: 'test',
      webOrigins: [WEB_ORIGIN],
      prisma,
      auth,
      checkDb: async () => {
        throw new Error('connection refused');
      },
      workflow: createTestWorkflow().workflow,
    });
    expect((await request(app).get('/readyz')).status).toBe(503);
  });
});

describe('sign-up', () => {
  it('emails a 6-digit code, then creates the account and signs the user in', async () => {
    const t = setup();
    const session = await t.register('  Dana@Ledgerly.Example ');

    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]?.to).toBe(EMAIL);
    expect(session.user).toMatchObject({ email: EMAIL, name: 'Dana Employee' });
    expect(session.user.roles).toEqual(['Employee']);

    const me = await request(t.app).get('/api/me').set('Authorization', `Bearer ${session.token}`);
    expect(me.status).toBe(200);
    expect(meResponseSchema.parse(me.body).email).toBe(EMAIL);
    expect(me.headers['cache-control']).toBe('no-store');
  });

  it('stores only hashes of the password, the code and the session token', async () => {
    const t = setup();
    await request(t.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    const code = t.lastCode();
    const storedCode = await prisma.emailCode.findFirstOrThrow();
    expect(storedCode.codeHash).not.toContain(code);

    const session = await t.register('second@ledgerly.example');
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'second@ledgerly.example' },
    });
    expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
    const storedSession = await prisma.session.findFirstOrThrow();
    expect(storedSession.tokenHash).not.toBe(session.token);
  });

  it('rejects a wrong code and creates no account', async () => {
    const t = setup();
    await request(t.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    const wrong = t.lastCode() === '000000' ? '000001' : '000000';

    const res = await request(t.app)
      .post('/api/auth/register/complete')
      .send({ email: EMAIL, code: wrong, name: 'Dana', password: PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_code');
    expect(await prisma.user.count()).toBe(0);
  });

  it('locks a code after five wrong guesses, even if the sixth guess is right', async () => {
    const t = setup();
    await request(t.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    const code = t.lastCode();
    const wrong = code === '000000' ? '000001' : '000000';
    const complete = (guess: string) =>
      request(t.app)
        .post('/api/auth/register/complete')
        .send({ email: EMAIL, code: guess, name: 'Dana', password: PASSWORD });

    for (let i = 0; i < 5; i++) expect((await complete(wrong)).status).toBe(400);
    expect((await complete(code)).status).toBe(400);
  });

  it('rejects an expired code and a reused code', async () => {
    const t = setup();
    await request(t.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    const body = { email: EMAIL, code: t.lastCode(), name: 'Dana', password: PASSWORD };

    t.advance(EMAIL_CODE_TTL_MS + 1000);
    expect((await request(t.app).post('/api/auth/register/complete').send(body)).status).toBe(400);

    const other = setup();
    const otherEmail = 'other@ledgerly.example';
    await other.register(otherEmail);
    const reuse = await request(other.app)
      .post('/api/auth/register/complete')
      .send({ ...body, email: otherEmail, code: other.lastCode() });
    expect(reuse.status).toBe(400);
  });

  it('does not let a code issued for one address verify another', async () => {
    const t = setup();
    await request(t.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    const res = await request(t.app)
      .post('/api/auth/register/complete')
      .send({ email: 'mallory@evil.example', code: t.lastCode(), name: 'M', password: PASSWORD });
    expect(res.status).toBe(400);
  });

  it('answers identically for an address that already has an account, and sends nothing', async () => {
    const t = setup();
    await t.register();
    t.advance(EMAIL_CODE_COOLDOWN_MS + 1000);

    const res = await request(t.app).post('/api/auth/register/start').send({ email: EMAIL });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'code_sent' });
    expect(t.outbox).toHaveLength(1);
  });

  it('sends at most one code per address per minute', async () => {
    const t = setup();
    const start = () => request(t.app).post('/api/auth/register/start').send({ email: EMAIL });
    await start().expect(202);
    await start().expect(202);
    expect(t.outbox).toHaveLength(1);

    t.advance(EMAIL_CODE_COOLDOWN_MS + 1000);
    await start().expect(202);
    expect(t.outbox).toHaveLength(2);
  });

  it.each([
    ['a short password', { password: 'short' }],
    ['a malformed code', { code: '12ab' }],
    ['an invalid email', { email: 'not-an-email' }],
    ['a blank name', { name: '   ' }],
  ])('rejects %s with a validation error', async (_label, override) => {
    const { app } = setup();
    const res = await request(app)
      .post('/api/auth/register/complete')
      .send({ email: EMAIL, code: '123456', name: 'Dana', password: PASSWORD, ...override });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('makes the configured bootstrap address the first Admin', async () => {
    const t = setup();
    const session = await t.register(ADMIN_EMAIL);
    expect(session.user.roles).toEqual([...ROLES]);
  });

  it('reports 503 when the email cannot be sent, and allows an immediate retry', async () => {
    const failing = setup({ emailFails: true });
    const res = await request(failing.app).post('/api/auth/register/start').send({ email: EMAIL });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('email_unavailable');

    const working = setup();
    await request(working.app).post('/api/auth/register/start').send({ email: EMAIL }).expect(202);
    expect(working.outbox).toHaveLength(1);
  });
});

describe('sign-in', () => {
  it('signs in with the right password', async () => {
    const t = setup();
    await t.register();
    const res = await t.login();
    expect(res.status).toBe(200);
    expect(sessionResponseSchema.parse(res.body).user.email).toBe(EMAIL);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const t = setup();
    await t.register();
    const wrongPassword = await t.login(EMAIL, 'not the right password');
    const unknownUser = await t.login('nobody@ledgerly.example', PASSWORD);

    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe(unknownUser.body.error.message);
    expect(wrongPassword.body.error.code).toBe('invalid_credentials');
  });

  it('locks the account for 15 minutes after five wrong passwords', async () => {
    const t = setup();
    await t.register();
    for (let i = 0; i < 5; i++) expect((await t.login(EMAIL, 'wrong password!')).status).toBe(401);

    expect((await t.login()).status).toBe(401);
    t.advance(LOCKOUT_MS + 1000);
    expect((await t.login()).status).toBe(200);
  });
});

describe('sessions', () => {
  it('rejects requests with no token or an unknown token', async () => {
    const { app } = setup();
    const none = await request(app).get('/api/me');
    expect(none.status).toBe(401);
    expect(none.body.error.correlationId).toBe(none.headers['x-correlation-id']);

    const unknown = await request(app).get('/api/me').set('Authorization', 'Bearer made-up-token');
    expect(unknown.status).toBe(401);
  });

  it('expires a session after 12 hours', async () => {
    const t = setup();
    const { token } = await t.register();
    const me = () => request(t.app).get('/api/me').set('Authorization', `Bearer ${token}`);

    t.advance(SESSION_TTL_MS - 60_000);
    expect((await me()).status).toBe(200);
    t.advance(2 * 60_000);
    expect((await me()).status).toBe(401);
  });

  it('revokes the session on sign-out', async () => {
    const t = setup();
    const { token } = await t.register();
    const bearer = { Authorization: `Bearer ${token}` };

    await request(t.app).post('/api/auth/logout').set(bearer).expect(204);
    expect((await request(t.app).get('/api/me').set(bearer)).status).toBe(401);
  });
});

describe('password reset', () => {
  it('sets a new password, signs out every session, and clears a lockout', async () => {
    const t = setup();
    const { token } = await t.register();
    for (let i = 0; i < 5; i++) await t.login(EMAIL, 'wrong password!');

    t.advance(EMAIL_CODE_COOLDOWN_MS + 1000);
    await request(t.app).post('/api/auth/password/forgot').send({ email: EMAIL }).expect(202);
    expect(t.outbox.at(-1)?.subject).toMatch(/reset/i);

    const newPassword = 'a brand new passphrase';
    await request(t.app)
      .post('/api/auth/password/reset')
      .send({ email: EMAIL, code: t.lastCode(), password: newPassword })
      .expect(204);

    const oldSession = await request(t.app).get('/api/me').set('Authorization', `Bearer ${token}`);
    expect(oldSession.status).toBe(401);
    expect((await t.login(EMAIL, PASSWORD)).status).toBe(401);
    expect((await t.login(EMAIL, newPassword)).status).toBe(200);
  });

  it('answers 202 and sends nothing for an unknown address', async () => {
    const t = setup();
    const res = await request(t.app)
      .post('/api/auth/password/forgot')
      .send({ email: 'nobody@ledgerly.example' });
    expect(res.status).toBe(202);
    expect(t.outbox).toHaveLength(0);
  });

  it('does not accept a sign-up code as a reset code', async () => {
    const t = setup();
    await t.register();
    const other = 'other@ledgerly.example';
    await request(t.app).post('/api/auth/register/start').send({ email: other }).expect(202);

    const res = await request(t.app)
      .post('/api/auth/password/reset')
      .send({ email: other, code: t.lastCode(), password: 'a brand new passphrase' });
    expect(res.status).toBe(400);
  });
});

describe('abuse protection', () => {
  it('rate-limits the public auth endpoints per client', async () => {
    const t = setup();
    let last = 0;
    for (let i = 0; i <= AUTH_RATE_LIMIT; i++)
      last = (await t.login('nobody@ledgerly.example')).status;
    expect(last).toBe(429);
  });

  it('allows the configured web origin and no other', async () => {
    const { app } = setup();
    const preflight = (origin: string) =>
      request(app)
        .options('/api/me')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET');

    expect((await preflight(WEB_ORIGIN)).headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(
      (await preflight('https://evil.example')).headers['access-control-allow-origin'],
    ).toBeUndefined();
  });

  it('returns 404 in the standard error shape for unknown routes', async () => {
    const res = await request(setup().app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});

describe('requireRole', () => {
  it('blocks users without an allowed role and admits those with one', async () => {
    const t = setup();
    const employee = await t.register();
    const admin = await t.register(ADMIN_EMAIL);

    const app = express();
    app.use(requestContext(logger));
    app.get('/finance-only', authenticate(t.auth), requireRole('Finance', 'Admin'), (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);
    const get = (token: string) =>
      request(app).get('/finance-only').set('Authorization', `Bearer ${token}`);

    expect((await get(employee.token)).status).toBe(403);
    expect((await get(admin.token)).status).toBe(200);
  });
});
