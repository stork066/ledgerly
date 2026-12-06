import {
  sessionResponseSchema,
  type CompleteRegistrationRequest,
  type LoginRequest,
  type ResetPasswordRequest,
  type SessionResponse,
} from '@ledgerly/shared';
import { setSession } from '@/auth/session';
import { api, ApiRequestError } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';

function startSession({ token, expiresAt, user }: SessionResponse): void {
  queryClient.setQueryData(['me'], user);
  setSession({ token, expiresAt });
}

export async function signIn(input: LoginRequest): Promise<void> {
  startSession(
    await api('/api/auth/login', { method: 'POST', body: input, schema: sessionResponseSchema }),
  );
}

// Sign-up step 1 (also used for "resend code").
export function sendVerificationCode(email: string): Promise<void> {
  return api('/api/auth/register/start', { method: 'POST', body: { email } });
}

// Sign-up step 2: creates the account and signs in.
export async function completeRegistration(input: CompleteRegistrationRequest): Promise<void> {
  startSession(
    await api('/api/auth/register/complete', {
      method: 'POST',
      body: input,
      schema: sessionResponseSchema,
    }),
  );
}

export function sendPasswordResetCode(email: string): Promise<void> {
  return api('/api/auth/password/forgot', { method: 'POST', body: { email } });
}

export function resetPassword(input: ResetPasswordRequest): Promise<void> {
  return api('/api/auth/password/reset', { method: 'POST', body: input });
}

export async function signOut(): Promise<void> {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Even if the server cannot be reached, the token is dropped from this browser.
  } finally {
    setSession(null);
  }
}

// Plain-language message for a failed auth request.
export function authErrorMessage(error: unknown): string {
  const code = error instanceof ApiRequestError ? error.code : undefined;
  switch (code) {
    case 'invalid_credentials':
      return 'That email and password do not match an account. New to Ledgerly? Create an account first. Sign-in pauses for 15 minutes after five failed attempts.';
    case 'invalid_code':
      return 'That code is incorrect or has expired. Request a new code and try again.';
    case 'rate_limited':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'email_unavailable':
      return 'We could not send the email. Please try again in a minute.';
    case 'network_error':
      return 'Cannot reach Ledgerly. Check your connection and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
