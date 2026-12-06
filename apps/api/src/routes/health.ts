import { Router } from 'express';

// /healthz = process is up (liveness). /readyz = process can reach the database (readiness).
export function healthRoutes(checkDb: () => Promise<unknown>, version: string): Router {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', version });
  });

  router.get('/readyz', async (req, res) => {
    try {
      await checkDb();
      res.json({ status: 'ready', version });
    } catch (err) {
      req.log.error({ err }, 'readiness check failed');
      res.status(503).json({ status: 'unavailable', version });
    }
  });

  return router;
}
