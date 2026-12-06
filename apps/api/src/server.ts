import { pino } from 'pino';
import { createApp } from './app.ts';
import { createTokenVerifier } from './auth/tokenVerifier.ts';
import { config } from './config.ts';
import { createPrisma } from './db.ts';
import { createPrismaUserStore } from './users/userStore.ts';

const logger = pino({ level: config.LOG_LEVEL });
const prisma = createPrisma(config.DATABASE_URL);

const app = createApp({
  logger,
  version: config.GIT_SHA,
  webOrigins: config.WEB_ORIGINS,
  verifyAccessToken: createTokenVerifier({
    tenantId: config.ENTRA_TENANT_ID,
    audience: config.ENTRA_API_CLIENT_ID,
  }),
  users: createPrismaUserStore(prisma),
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
