/**
 * Renders the TEMPORARY brand mark (until the official logo is supplied) into PWA PNG icons
 * using headless Chromium (Playwright). Re-run after replacing apps/web/public/favicon.svg.
 *   npx tsx scripts/gen-icons.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const pub = join(import.meta.dirname, '..', 'apps', 'web', 'public');
const svg = readFileSync(join(pub, 'favicon.svg'), 'utf8');
const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

const targets = [
  { file: 'icons/icon-192.png', size: 192, maskable: false },
  { file: 'icons/icon-512.png', size: 512, maskable: false },
  { file: 'icons/apple-touch-icon.png', size: 180, maskable: true },
  // Maskable: full-bleed berry background, artwork inside the 80% safe zone.
  { file: 'icons/icon-maskable-512.png', size: 512, maskable: true },
];

// Uses the locally installed Google Chrome (Playwright's bundled Chromium does not support macOS 13).
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const t of targets) {
  const art = t.maskable
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${t.size}" height="${t.size}"><rect width="64" height="64" fill="#8E2C48"/><g transform="translate(6.4 6.4) scale(0.8)">${inner}</g></svg>`
    : svg.replace('<svg ', `<svg width="${t.size}" height="${t.size}" `);
  await page.setViewportSize({ width: t.size, height: t.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${art}</body></html>`);
  await page.locator('svg').first().screenshot({ path: join(pub, t.file), omitBackground: true });
  console.log(`wrote ${t.file}`);
}
await browser.close();
