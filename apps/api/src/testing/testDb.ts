import { createPrisma } from '../db.ts';

// A separate database from local development, so tests can wipe it freely.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://ledgerly:ledgerly@localhost:5432/ledgerly_test';

export const prisma = createPrisma(TEST_DATABASE_URL);

export async function resetDb(): Promise<void> {
  await prisma.$executeRaw`TRUNCATE "User", "EmailCode" CASCADE`;
}
