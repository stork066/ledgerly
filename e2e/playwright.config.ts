import { defineConfig, devices } from '@playwright/test';

// The demo script end to end. Runs against a running site: local dev by default, or the live
// site with E2E_WEB_URL. Needs the seeded demo accounts and their password in E2E_PASSWORD.
export default defineConfig({
  testDir: '.',
  timeout: 4 * 60_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:5173',
    ...devices['Desktop Chrome'],
    viewport: { width: 1400, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  outputDir: '../test-results/e2e',
});
