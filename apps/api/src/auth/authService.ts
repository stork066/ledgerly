import {
  ROLES,
  type CompleteRegistrationRequest,
  type LoginRequest,
  type ResetPasswordRequest,
  type Role,
  type SessionResponse,
} from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import type { EmailSender } from '../email/emailSender.ts';
import { passwordResetEmail, verificationEmail } from '../email/templates.ts';
import { HttpError } from '../errors.ts';
import { EmailCodePurpose } from '../generated/prisma/client.ts';
import { getProfile } from '../users/profile.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { hashesEqual, hashSecret, newEmailCode, newSessionToken } from './secrets.ts';

export const SESSION_TTL_MS = 12 * 60 * 60_000;
export const EMAIL_CODE_TTL_MS = 15 * 60_000;
export const EMAIL_CODE_COOLDOWN_MS = 60_000;
export const MAX_EMAIL_CODE_ATTEMPTS = 5;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60_000;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  sessionId: string;
}

export interface AuthServiceOptions {
  prisma: PrismaClient;
  email: EmailSender;
  // Whoever registers with this address becomes the first Admin.
  bootstrapAdminEmail?: string;
  // Injectable clock so tests can fast-forward past expiries.
  now?: () => Date;
}

export type AuthService = ReturnType<typeof createAuthService>;

// The same error for "no such account", "wrong password" and "locked", so responses never
// reveal which email addresses have accounts.
const invalidCredentials = () =>
  new HttpError(401, 'invalid_credentials', 'Invalid email or password');
const invalidCode = () =>
  new HttpError(400, 'invalid_code', 'That code is incorrect or has expired');

const codeHash = (purpose: EmailCodePurpose, email: string, code: string) =>
  hashSecret(`${purpose}:${email}:${code}`);

export function createAuthService(options: AuthServiceOptions) {
  const { prisma, email: emailSender, bootstrapAdminEmail } = options;
  const now = options.now ?? (() => new Date());

  // Verified against when the account does not exist, so both paths take the same time.
  const decoyHash = hashPassword(newSessionToken());

  async function sendCode(email: string, purpose: EmailCodePurpose): Promise<void> {
    const current = now();
    const key = { email_purpose: { email, purpose } };

    // At most one email per address per minute, so the form cannot flood a mailbox.
    const previous = await prisma.emailCode.findUnique({ where: key });
    if (previous && current.getTime() - previous.createdAt.getTime() < EMAIL_CODE_COOLDOWN_MS) {
      return;
    }

    const code = newEmailCode();
    const fresh = {
      codeHash: codeHash(purpose, email, code),
      attempts: 0,
      expiresAt: new Date(current.getTime() + EMAIL_CODE_TTL_MS),
      consumedAt: null,
      createdAt: current,
    };
    // A new code replaces (and so invalidates) the previous one.
    await prisma.emailCode.upsert({
      where: key,
      create: { email, purpose, ...fresh },
      update: fresh,
    });

    const message =
      purpose === EmailCodePurpose.VERIFY_EMAIL
        ? verificationEmail(email, code)
        : passwordResetEmail(email, code);
    try {
      await emailSender.send(message);
    } catch (cause) {
      await prisma.emailCode.delete({ where: key });
      throw new HttpError(
        503,
        'email_unavailable',
        'We could not send the email. Please try again in a minute.',
        { cause },
      );
    }
  }

  async function redeemCode(
    email: string,
    purpose: EmailCodePurpose,
    code: string,
  ): Promise<boolean> {
    const current = now();
    // Counting the attempt first, atomically, caps guesses at five even under parallel requests.
    const { count } = await prisma.emailCode.updateMany({
      where: {
        email,
        purpose,
        consumedAt: null,
        expiresAt: { gt: current },
        attempts: { lt: MAX_EMAIL_CODE_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
    });
    if (count === 0) return false;

    const record = await prisma.emailCode.findUnique({
      where: { email_purpose: { email, purpose } },
    });
    if (!record || !hashesEqual(record.codeHash, codeHash(purpose, email, code))) return false;

    // Single use: only one request can flip consumedAt from null.
    const consumed = await prisma.emailCode.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: current },
    });
    return consumed.count === 1;
  }

  async function startSession(userId: string): Promise<SessionResponse> {
    const current = now();
    const token = newSessionToken();
    const expiresAt = new Date(current.getTime() + SESSION_TTL_MS);

    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId, expiresAt: { lte: current } } }),
      prisma.session.create({ data: { userId, tokenHash: hashSecret(token), expiresAt } }),
    ]);

    const user = await getProfile(prisma, userId);
    if (!user) throw new Error('user disappeared while signing in');
    return { token, expiresAt: expiresAt.toISOString(), user };
  }

  return {
    // Sign-up step 1: email a verification code. Always succeeds from the caller's point of view.
    async startRegistration(email: string): Promise<void> {
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) return;
      await sendCode(email, EmailCodePurpose.VERIFY_EMAIL);
    },

    // Sign-up step 2: the code proves mailbox ownership; only then is the account created.
    async completeRegistration(input: CompleteRegistrationRequest): Promise<SessionResponse> {
      const { email, code, name, password } = input;
      if (!(await redeemCode(email, EmailCodePurpose.VERIFY_EMAIL, code))) throw invalidCode();

      const roles: Role[] = email === bootstrapAdminEmail ? [...ROLES] : ['Employee'];
      const passwordHash = await hashPassword(password);
      let userId: string;
      try {
        ({ id: userId } = await prisma.user.create({
          data: { email, name, passwordHash, roles },
          select: { id: true },
        }));
      } catch (err) {
        // P2002 = unique violation: the account was created by a parallel request.
        if ((err as { code?: string }).code === 'P2002') throw invalidCode();
        throw err;
      }
      return startSession(userId);
    },

    async login({ email, password }: LoginRequest): Promise<SessionResponse> {
      const current = now();
      const user = await prisma.user.findUnique({ where: { email } });

      if (!user || (user.lockedUntil && user.lockedUntil > current)) {
        await verifyPassword(password, await decoyHash);
        throw invalidCredentials();
      }

      if (!(await verifyPassword(password, user.passwordHash))) {
        const { failedLoginCount } = await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        });
        if (failedLoginCount >= MAX_FAILED_LOGINS) {
          // Slows password guessing to 5 tries per 15 minutes per account.
          await prisma.user.update({
            where: { id: user.id },
            data: { failedLoginCount: 0, lockedUntil: new Date(current.getTime() + LOCKOUT_MS) },
          });
        }
        throw invalidCredentials();
      }

      if (user.failedLoginCount > 0 || user.lockedUntil) {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: 0, lockedUntil: null },
        });
      }
      return startSession(user.id);
    },

    // Resolves a bearer token to its user, or null when the session is unknown or expired.
    async authenticate(token: string): Promise<AuthUser | null> {
      const session = await prisma.session.findUnique({
        where: { tokenHash: hashSecret(token) },
        include: { user: { select: { id: true, name: true, email: true, roles: true } } },
      });
      if (!session || session.expiresAt <= now()) return null;
      return { ...session.user, sessionId: session.id };
    },

    async logout(sessionId: string): Promise<void> {
      await prisma.session.deleteMany({ where: { id: sessionId } });
    },

    // Always succeeds from the caller's point of view, whether or not the account exists.
    async requestPasswordReset(email: string): Promise<void> {
      const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (!user) return;
      await sendCode(email, EmailCodePurpose.RESET_PASSWORD);
    },

    async resetPassword({ email, code, password }: ResetPasswordRequest): Promise<void> {
      if (!(await redeemCode(email, EmailCodePurpose.RESET_PASSWORD, code))) throw invalidCode();

      const passwordHash = await hashPassword(password);
      const user = await prisma.user.update({
        where: { email },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
        select: { id: true },
      });
      // Signs out every device, in case the old password had leaked.
      await prisma.session.deleteMany({ where: { userId: user.id } });
    },
  };
}
