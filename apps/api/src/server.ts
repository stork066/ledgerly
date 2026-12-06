import { pino } from 'pino';
import { createApp } from './app.ts';
import { createAuthService } from './auth/authService.ts';
import { config } from './config.ts';
import { createPrisma } from './db.ts';
import { createAcsEmailSender, createConsoleEmailSender } from './email/emailSender.ts';

const logger = pino({ level: config.LOG_LEVEL });
const prisma = createPrisma(config.DATABASE_URL);

const email =
  config.ACS_ENDPOINT && config.EMAIL_SENDER_ADDRESS
    ? createAcsEmailSender(config.ACS_ENDPOINT, config.EMAIL_SENDER_ADDRESS)
    : createConsoleEmailSender(logger);

const app = createApp({
  logger,
  version: config.GIT_SHA,
  webOrigins: config.WEB_ORIGINS,
  prisma,
  auth: createAuthService({ prisma, email, bootstrapAdminEmail: config.BOOTSTRAP_ADMIN_EMAIL }),
  checkDb: () => prisma.$queryRaw`SELECT 1`,
});

const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, version: config.GIT_SHA }, 'Ledgerly API listening');
});

// Container Apps sends SIGTERM on scale-in and deploys: finish in-flight requests, then exit.
function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
