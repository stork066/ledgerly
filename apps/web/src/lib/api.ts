import type { z } from 'zod';
import { apiErrorSchema } from '@ledgerly/shared';
import { getApiAccessToken } from '@/auth/msal';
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

// Calls the Ledgerly API with the user's access token and validates the response shape.
export async function apiGet<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const correlationId = crypto.randomUUID();
  const response = await fetch(`${config.apiBaseUrl}${path}`, {
    headers: {
      Authorization: `Bearer ${await getApiAccessToken()}`,
      'X-Correlation-Id': correlationId,
    },
  });

  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(await response.json().catch(() => null));
    const error = parsed.success ? parsed.data.error : undefined;
    throw new ApiRequestError(
      response.status,
      error?.code ?? 'unknown_error',
      error?.message ?? 'The request failed',
      error?.correlationId ?? correlationId,
    );
  }

  return schema.parse(await response.json());
}
