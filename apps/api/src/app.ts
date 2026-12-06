import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { authenticate } from './auth/middleware.ts';
import type { VerifyAccessToken } from './auth/tokenVerifier.ts';
import { HttpError, notFound } from './errors.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { requestContext } from './middleware/requestContext.ts';
import { healthRoutes } from './routes/health.ts';
import { meRoutes } from './routes/me.ts';
import type { UserStore } from './users/userStore.ts';

export interface AppDeps {
  logger: Logger;
  version: string;
  // Browser origins allowed by CORS (the Static Web App, plus localhost in dev).
  webOrigins: string[];
  verifyAccessToken: VerifyAccessToken;
  users: UserStore;
  checkDb: () => Promise<unknown>;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // Exactly one proxy (the Container Apps ingress) sits in front, so req.ip is the real client IP.
  app.set('trust proxy', 1);

  app.use(requestContext(deps.logger));
  app.use(
    helmet({
      // This service only returns JSON, so nothing may be loaded or framed from it.
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );

  // Health probes sit before CORS and rate limiting so the platform can always reach them.
  app.use(healthRoutes(deps.checkDb, deps.version));

  app.use(
    cors({
      origin: deps.webOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Correlation-Id'],
      exposedHeaders: ['X-Correlation-Id'],
      maxAge: 600,
    }),
  );
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: () => {
        throw new HttpError(429, 'rate_limited', 'Too many requests, please slow down');
      },
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Everything under /api requires a valid Entra access token and at least one app role.
  const auth = authenticate(deps.verifyAccessToken, deps.users);
  app.use('/api/me', auth, meRoutes(deps.users));

  app.use(() => {
    throw notFound();
  });
  app.use(errorHandler);

  return app;
}
