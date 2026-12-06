import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { TEST_DATABASE_URL } from './testDb.ts';

// Runs once before the test suite: creates the test database if needed and applies migrations.
export default function setup() {
  try {
    execFileSync('npx', ['--no', 'prisma', 'migrate', 'deploy'], {
      cwd: path.resolve(import.meta.dirname, '../..'),
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });
  } catch (err) {
    const output = (err as { stderr?: Buffer }).stderr?.toString() ?? String(err);
    throw new Error(`Could not prepare the test database. Is "npm run db:up" running?\n${output}`, {
      cause: err,
    });
  }
}
