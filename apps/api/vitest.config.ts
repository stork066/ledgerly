import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Tests share one Postgres database, so files run one at a time.
    fileParallelism: false,
    globalSetup: './src/testing/globalSetup.ts',
  },
});
