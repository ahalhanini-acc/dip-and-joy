import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Full-evidence run: same suite, projects and DEV-only web server as playwright.config.ts, but records
 * trace + screenshot + video for EVERY test. Artifacts contain typed values (incl. the DEV test password
 * and TOTP codes): they stay in the gitignored test-results/ and playwright-report/ folders — never share them.
 *   npx playwright test -c playwright.artifacts.config.ts
 */
export default defineConfig({
  ...base,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/full' }], ['json', { outputFile: 'test-results/full-results.json' }]],
  use: { ...base.use, trace: 'on', screenshot: 'on', video: 'on' },
});
