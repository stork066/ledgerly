import { z } from 'zod';
import { meResponseSchema } from './users.ts';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// Emails are compared case-insensitively, so they are always stored and sent lowercased.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Enter a valid email address')
  .pipe(z.email('Enter a valid email address'));

// Length over composition rules (NIST SP 800-63B).
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const emailCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code from the email');

// Step 1 of sign-up, "resend code", and "forgot password" all take just an email.
export const emailRequestSchema = z.object({ email: emailSchema });
export type EmailRequest = z.infer<typeof emailRequestSchema>;

// Step 2 of sign-up. The password is only accepted together with a code from the mailbox, so
// nobody can pre-register someone else's address with a password of their choosing.
export const completeRegistrationRequestSchema = z.object({
  email: emailSchema,
  code: emailCodeSchema,
  name: z.string().trim().min(1, 'Enter your name').max(100, 'Use at most 100 characters'),
  password: newPasswordSchema,
});
export type CompleteRegistrationRequest = z.infer<typeof completeRegistrationRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  email: emailSchema,
  code: emailCodeSchema,
  password: newPasswordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const sessionResponseSchema = z.object({
  // Opaque bearer token. The server stores only its hash.
  token: z.string().min(1),
  expiresAt: z.iso.datetime(),
  user: meResponseSchema,
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
