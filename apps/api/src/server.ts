import { pino } from 'pino';
import { createApp } from './app.ts';
import { createAuthService } from './auth/authService.ts';
import { config } from './config.ts';
import { createPrisma } from './db.ts';
import { createAcsEmailSender, createConsoleEmailSender } from './email/emailSender.ts';
import { createDocumentIntelligenceOcr } from './receipts/ocr.ts';
import {
  createAzureReceiptStorage,
  createAzuriteReceiptStorage,
  type ReceiptStorage,
} from './receipts/storage.ts';
import { createHttpAiReviewer } from './workflow/aiReview.ts';
import { createEmailNotifier } from './workflow/notify.ts';
import { createWorkflow } from './workflow/service.ts';

const logger = pino({ level: config.LOG_LEVEL });
const prisma = createPrisma(config.DATABASE_URL);

const email =
  config.ACS_ENDPOINT && config.EMAIL_SENDER_ADDRESS
    ? createAcsEmailSender(config.ACS_ENDPOINT, config.EMAIL_SENDER_ADDRESS)
    : createConsoleEmailSender(logger);

async function receiptStorage(): Promise<ReceiptStorage | null> {
  if (config.STORAGE_BLOB_ENDPOINT) {
    return createAzureReceiptStorage(config.STORAGE_BLOB_ENDPOINT, config.RECEIPTS_CONTAINER);
  }
  if (config.NODE_ENV !== 'development') return null;
  try {
    return await createAzuriteReceiptStorage(config.RECEIPTS_CONTAINER, config.WEB_ORIGINS);
  } catch (err) {
    logger.warn({ err }, 'Azurite is not reachable (npm run db:up); receipt upload is disabled');
    return null;
  }
}

const receipts = await receiptStorage();
if (!receipts) logger.warn('receipt storage is not configured; receipt upload is disabled');

const aiSecret = config.AI_WEBHOOK_SECRET ?? null;
const reviewer =
  config.AI_REVIEW_WEBHOOK_URL && aiSecret
    ? createHttpAiReviewer(config.AI_REVIEW_WEBHOOK_URL, aiSecret)
    : null;
if (!reviewer) logger.warn('n8n is not configured; submissions skip the AI review');

const workflow = createWorkflow({
  prisma,
  reviewer,
  receipts,
  notifier: createEmailNotifier({
    prisma,
    email,
    webOrigin: config.WEB_ORIGINS[0] ?? '',
    logger,
  }),
  logger,
  now: () => new Date(),
  reviewTimeoutMs: config.AI_REVIEW_TIMEOUT_MS,
});

// Reviews with no callback in time are routed to the manager. Safe with several replicas:
// each report is locked and re-checked before it changes.
const sweep = setInterval(() => {
  workflow.expireOverdue().catch((err: unknown) => logger.error({ err }, 'AI review sweep failed'));
}, 10_000);
sweep.unref();

const app = createApp({
  logger,
  version: config.GIT_SHA,
  webOrigins: config.WEB_ORIGINS,
  prisma,
  auth: createAuthService({ prisma, email, bootstrapAdminEmail: config.BOOTSTRAP_ADMIN_EMAIL }),
  checkDb: () => prisma.$queryRaw`SELECT 1`,
  receipts,
  ocr: config.DOCUMENT_INTELLIGENCE_ENDPOINT
    ? createDocumentIntelligenceOcr(config.DOCUMENT_INTELLIGENCE_ENDPOINT)
    : null,
  workflow,
  aiWebhookSecret: aiSecret,
});

const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, version: config.GIT_SHA }, 'Ledgerly API listening');
});

// Container Apps sends SIGTERM on scale-in and deploys: finish in-flight requests, then exit.
function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  clearInterval(sweep);
  server.close(() => {
    void workflow
      .settle()
      .then(() => prisma.$disconnect())
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
