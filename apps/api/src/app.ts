import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { AuthService } from './auth/authService.ts';
import { authenticate } from './auth/middleware.ts';
import type { PrismaClient } from './db.ts';
import { HttpError, notFound } from './errors.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { requestContext } from './middleware/requestContext.ts';
import { authRoutes } from './routes/auth.ts';
import { healthRoutes } from './routes/health.ts';
import type { ReceiptOcr } from './receipts/ocr.ts';
import type { ReceiptStorage } from './receipts/storage.ts';
import { meRoutes } from './routes/me.ts';
import { reportRoutes } from './routes/reports.ts';
import { webhookRoutes } from './routes/webhooks.ts';
import type { Workflow } from './workflow/service.ts';

export interface AppDeps {
  logger: Logger;
  version: string;
  // Browser origins allowed by CORS (the Static Web App, plus localhost in dev).
  webOrigins: string[];
  prisma: PrismaClient;
  auth: AuthService;
  checkDb: () => Promise<unknown>;
  // Receipt storage and OCR are optional so the API still serves everything else without them.
  receipts?: ReceiptStorage | null;
  ocr?: ReceiptOcr | null;
  workflow: Workflow;
  // Shared HMAC secret for n8n callbacks; null disables the callback endpoint.
  aiWebhookSecret?: string | null;
  now?: () => Date;
}

function limiter(limit: number, windowMs: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: () => {
      throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait and try again.');
    },
  });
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
  app.use('/api', limiter(300, 60_000));
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        if (req.url?.startsWith('/api/webhooks/')) (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const requireSession = authenticate(deps.auth);
  const now = deps.now ?? (() => new Date());

  app.use(
    '/api/webhooks',
    webhookRoutes({ workflow: deps.workflow, secret: deps.aiWebhookSecret ?? null, now }),
  );

  // Sign-in endpoints are public, so they get a much tighter per-IP limit against guessing.
  app.use('/api/auth', limiter(30, 15 * 60_000), authRoutes(deps.auth, requireSession));

  // Everything else under /api requires a valid session.
  app.use('/api/me', requireSession, meRoutes(deps.prisma));
  app.use(
    '/api/reports',
    requireSession,
    reportRoutes({
      prisma: deps.prisma,
      receipts: deps.receipts ?? null,
      ocr: deps.ocr ?? null,
      workflow: deps.workflow,
      now,
    }),
  );

  app.use(() => {
    throw notFound();
  });
  app.use(errorHandler);

  return app;
}
