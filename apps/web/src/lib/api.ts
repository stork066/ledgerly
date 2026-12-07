import type { z } from 'zod';
import { apiErrorSchema } from '@ledgerly/shared';
import { getSession, setSession } from '@/auth/session';
import { config } from '@/config';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string;

  constructor(status: number, code: string, message: string, correlationId: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  // Validates the response body. Omit for endpoints whose body is not used.
  schema?: z.ZodType<T>;
}

// Calls the Ledgerly API, attaching the session token when signed in.
export async function api<T = void>(path: string, options: RequestOptions<T> = {}): Promise<T> {
  const correlationId = crypto.randomUUID();
  const session = getSession();
  const headers: Record<string, string> = { 'X-Correlation-Id': correlationId };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${config.apiBaseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiRequestError(0, 'network_error', 'Could not reach Ledgerly', correlationId);
  }

  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(await response.json().catch(() => null));
    const error = parsed.success ? parsed.data.error : undefined;
    // The server no longer accepts our session (expired or revoked): return to the sign-in page.
    if (response.status === 401 && session) setSession(null);
    throw new ApiRequestError(
      response.status,
      error?.code ?? 'unknown_error',
      error?.message ?? 'The request failed',
      error?.correlationId ?? correlationId,
    );
  }

  if (!options.schema) return undefined as T;
  return options.schema.parse(await response.json());
}
