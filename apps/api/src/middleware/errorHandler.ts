import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiError } from '@ledgerly/shared';
import { HttpError } from '../errors.ts';

function clientErrorStatus(err: unknown): number | undefined {
  // body-parser and friends throw errors carrying a 4xx `status` (payload too large, bad JSON).
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const correlationId = String(req.id);
  const send = (status: number, code: string, message: string) => {
    const body: ApiError = { error: { code, message, correlationId } };
    res.status(status).json(body);
  };

  if (err instanceof HttpError) {
    if (err.status >= 500) req.log.error({ err }, 'request failed');
    return send(err.status, err.code, err.message);
  }
  if (err instanceof ZodError) return send(400, 'validation_error', 'Request validation failed');

  const status = clientErrorStatus(err);
  if (status) return send(status, 'bad_request', 'The request could not be processed');

  // Never leak internals to the client; the correlation ID links the response to this log line.
  req.log.error({ err }, 'unhandled error');
  send(500, 'internal_error', 'Something went wrong on our side');
};
