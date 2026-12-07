import { randomBytes } from 'node:crypto';
import { pino } from 'pino';
import { hashPassword } from './auth/password.ts';
import { config } from './config.ts';
import { createPrisma } from './db.ts';
import { receiptStorageFromConfig } from './receipts/fromConfig.ts';
import { seedDemo } from './seed/seed.ts';

// Usage: `npm run seed` locally, or in the container: `node dist/seed.js`.
// Add --refresh-demo after a rehearsal to re-create the two reports the demo uses up.
// One password for all demo accounts: SEED_PASSWORD if set, otherwise generated and shown once.
const logger = pino({ level: 'info' });
const generated = !process.env.SEED_PASSWORD;
const password = process.env.SEED_PASSWORD ?? randomBytes(12).toString('base64url');
if (password.length < 12) {
  console.error('SEED_PASSWORD must be at least 12 characters');
  process.exit(1);
}

const prisma = createPrisma(config.DATABASE_URL);
try {
  const result = await seedDemo({
    prisma,
    storage: await receiptStorageFromConfig(logger),
    passwordHash: await hashPassword(password),
    logger,
    refreshDemo: process.argv.includes('--refresh-demo'),
  });
  console.log(`\nDemo reports created: ${result.reportsCreated}\n`);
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
