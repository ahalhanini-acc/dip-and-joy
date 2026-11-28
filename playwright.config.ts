import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the REAL stack: built PWA + Hono Worker (wrangler dev / workerd) + Neon DEV branch.
 * Requires .dev.vars (DATABASE_URL, DB_TARGET=dev, E2E_PASSWORD). Uses the locally installed Google Chrome
 * because Playwright's bundled Chromium does not support macOS 13; override with PW_CHANNEL.
 */
const channel = process.env.PW_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 45_000,
  use: {
    baseURL: 'http://localhost:8787',
    channel,
    timezoneId: 'Asia/Amman',
    // Traces record typed values (including test passwords): opt-in only, never attach them anywhere.
    trace: process.env.PW_TRACE ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1366, height: 860 } }, testIgnore: /(mobile|layout)\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel }, testMatch: /(mobile|layout)\.spec/ },
    // Tablet (portrait, touch) — §38 "mobile and tablet layouts".
    { name: 'tablet', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: false }, testMatch: /layout\.spec/ },
  ],
  webServer: {
    command: 'npm run build && npx wrangler dev --port 8787 --ip 127.0.0.1',
    url: 'http://localhost:8787/api/health',
    reuseExistingServer: true,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
