import { Router, type RequestHandler } from 'express';
import {
  completeRegistrationRequestSchema,
  emailRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
} from '@ledgerly/shared';
import type { AuthService } from '../auth/authService.ts';
import { unauthorized } from '../errors.ts';

// Public sign-up, sign-in and password-reset endpoints. Every body is validated with the same
// Zod schemas the web forms use.
export function authRoutes(auth: AuthService, authenticate: RequestHandler): Router {
  const router = Router();

  // The two "send me a code" endpoints answer 202 whether or not the address has an account.
  router.post('/register/start', async (req, res) => {
    const { email } = emailRequestSchema.parse(req.body);
    await auth.startRegistration(email);
    res.status(202).json({ status: 'code_sent' });
  });

  router.post('/register/complete', async (req, res) => {
    const session = await auth.completeRegistration(
      completeRegistrationRequestSchema.parse(req.body),
    );
    res.status(201).json(session);
  });

  router.post('/login', async (req, res) => {
    res.json(await auth.login(loginRequestSchema.parse(req.body)));
  });

  router.post('/logout', authenticate, async (req, res) => {
    if (!req.user) throw unauthorized();
    await auth.logout(req.user.sessionId);
    res.status(204).end();
  });

  router.post('/password/forgot', async (req, res) => {
    const { email } = emailRequestSchema.parse(req.body);
    await auth.requestPasswordReset(email);
    res.status(202).json({ status: 'code_sent' });
  });

  router.post('/password/reset', async (req, res) => {
    await auth.resetPassword(resetPasswordRequestSchema.parse(req.body));
    res.status(204).end();
  });

  return router;
}
