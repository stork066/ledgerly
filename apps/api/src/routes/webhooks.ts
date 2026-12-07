import { Router } from 'express';
import { HttpError } from '../errors.ts';
import {
  callbackSchema,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from '../workflow/aiReview.ts';
import type { Workflow } from '../workflow/service.ts';

declare module 'express-serve-static-core' {
  interface Request {
    // The exact bytes of a webhook body, kept so the HMAC is checked against what was signed.
    rawBody?: Buffer;
  }
}

// Server-to-server callbacks. No session: the HMAC signature is the authentication.
export function webhookRoutes(deps: {
  workflow: Workflow;
  secret: string | null;
  now: () => Date;
}): Router {
  const router = Router();

  router.post('/ai-review', async (req, res) => {
    if (!deps.secret) {
      throw new HttpError(503, 'webhook_disabled', 'AI review callbacks are not configured');
    }
    const signed =
      req.rawBody &&
      verifySignature(
        deps.secret,
        { signature: req.get(SIGNATURE_HEADER), timestamp: req.get(TIMESTAMP_HEADER) },
        req.rawBody,
        deps.now(),
      );
    if (!signed) throw new HttpError(401, 'invalid_signature', 'Invalid or expired signature');

    const callback = callbackSchema.parse(req.body);
    const accepted = await deps.workflow.completeReview(callback, req.body, String(req.id));
    req.log.info(
      { reportId: callback.reportId, attempt: callback.attempt, accepted },
      'AI review callback',
    );
    res.json({ accepted });
  });

  return router;
}
