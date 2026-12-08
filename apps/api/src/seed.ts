import { randomBytes } from 'node:crypto';
import { pino } from 'pino';
import { hashPassword } from './auth/password.ts';
import { config } from './config.ts';
import { createPrisma } from './db.ts';
import { receiptStorageFromConfig } from './receipts/fromConfig.ts';
import { seedDemo } from './seed/seed.ts';
import { createHttpAiReviewer } from './workflow/aiReview.ts';
import { createWorkflow } from './workflow/service.ts';

// Usage: `npm run seed` locally, or in the container: `node dist/seed.js`.
// Add --reset (after a rehearsal) to delete the demo accounts' reports and submit fresh ones,
// or --clear to delete them and submit nothing.
// One password for all demo accounts: SEED_PASSWORD if set, otherwise generated and shown once.
const logger = pino({ level: 'info' });
const generated = !process.env.SEED_PASSWORD;
const password = process.env.SEED_PASSWORD ?? randomBytes(12).toString('base64url');
if (password.length < 12) {
  console.error('SEED_PASSWORD must be at least 12 characters');
  process.exit(1);
}

const prisma = createPrisma(config.DATABASE_URL);
const storage = await receiptStorageFromConfig(logger);
const reviewer =
  config.AI_REVIEW_WEBHOOK_URL && config.AI_WEBHOOK_SECRET
    ? createHttpAiReviewer(config.AI_REVIEW_WEBHOOK_URL, config.AI_WEBHOOK_SECRET)
    : null;
if (!reviewer) logger.warn('n8n is not configured; the reports will show "AI review unavailable"');
// Every demo address is @ledgerly.example, which never receives email.
const workflow = createWorkflow({
  prisma,
  reviewer,
  receipts: storage,
  notifier: { statusChanged: async () => {} },
  logger,
  now: () => new Date(),
  reviewTimeoutMs: config.AI_REVIEW_TIMEOUT_MS,
});

try {
  const result = await seedDemo({
    prisma,
    storage,
    workflow,
    passwordHash: await hashPassword(password),
    logger,
    reset: process.argv.includes('--reset'),
    clear: process.argv.includes('--clear'),
    reviewWaitMs: config.AI_REVIEW_TIMEOUT_MS + 15_000,
  });
  if (result.reportsDeleted) console.log(`\nDeleted ${result.reportsDeleted} demo reports.`);
  console.log(`\nDemo reports submitted: ${result.reports.length}\n`);
  for (const r of result.reports) {
    console.log(`  ${r.title.padEnd(28)} ${r.status.padEnd(16)} ${r.verdict ?? ''}`);
    console.log(`  ${''.padEnd(28)} expected: ${r.expected}`);
  }
  console.log('');
  for (const account of result.accounts) {
    console.log(
      `  ${account.email.padEnd(32)} ${account.name.padEnd(14)} ${account.roles.join(', ')}`,
    );
  }
  console.log(
    generated
      ? `\nPassword for every demo account (shown once, not stored): ${password}\n`
      : '\nPassword: the SEED_PASSWORD you provided.\n',
  );
} finally {
  await prisma.$disconnect();
}
