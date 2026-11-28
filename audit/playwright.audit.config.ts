import { defineConfig } from '@playwright/test';

/**
 * AUDIT-ONLY browser walk (navigation, no business data entry) against wrangler dev + Neon DEV
 * (endpoint verified in ENVIRONMENT_SAFETY_REPORT.md). DEV writes are limited to the DEV-only e2e accounts
 * (seed:e2e resets them) and their sessions/login events. Traces are off (they would record passwords).
 */
export default defineConfig({
  testDir: 'e2e',
  globalSetup: '../e2e/global-setup.ts',
  workers: 1,
  retries: 0,
  timeout: 600_000,
  reporter: [['list']],
  outputDir: '../test-results/audit',
  use: { baseURL: 'http://localhost:8787', channel: process.env.PW_CHANNEL ?? 'chrome', timezoneId: 'Asia/Amman', trace: 'off', screenshot: 'off' },
  webServer: {
    command: 'npm run build && npx wrangler dev --port 8787 --ip 127.0.0.1',
    cwd: '..',
    url: 'http://localhost:8787/api/health',
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
