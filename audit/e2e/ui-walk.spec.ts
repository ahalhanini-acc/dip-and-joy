/**
 * AUDIT Sections 9 / 22 / addendum H (navigation part): visit every static route as the DEV e2e Owner,
 * in Arabic and English, across the six required viewports; record console errors, failed /api responses,
 * error/forbidden/not-found pages, missing #main, and horizontal overflow. Navigation only — no forms submitted.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';
import { ACCOUNTS } from '../../e2e/env';
import { login, useLocale } from '../../e2e/helpers';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'audit', 'evidence', 'ui');
mkdirSync(join(OUT, 'screens'), { recursive: true });

const ROUTES = ['/', '/customers', '/inquiries', '/orders', '/orders/new', '/calendar', '/carts', '/catalog/products', '/catalog/recipes', '/catalog/packages', '/events', '/checklist-templates', '/website', '/feedback', '/messaging', '/my-work', '/tasks', '/employees', '/attendance', '/payroll', '/transport', '/assets', '/reports', '/invoices', '/payments', '/receivables', '/accounting', '/financial-reports', '/inventory', '/purchasing', '/suppliers', '/approvals', '/admin/lookups', '/admin/users', '/admin/roles', '/admin/audit', '/admin/login-history', '/admin/settings', '/account', '/this-route-does-not-exist'];
const KEY_ROUTES = ['/', '/customers', '/orders', '/orders/new', '/calendar', '/events', '/invoices', '/receivables', '/inventory', '/payroll'];
const PUBLIC = ['/site', '/site/carts', '/site/packages', '/site/faq', '/site/request', '/q/invalid-token-xyz', '/f/invalid-token-xyz'];
const VIEWPORTS = [[360, 800], [390, 844], [768, 1024], [1024, 768], [1366, 768], [1920, 1080]] as const;

type Row = { route: string; lang: string; viewport: string; status: string; consoleErrors: string[]; apiFailures: string[]; overflowPx: number; heading: string; dir: string; ms: number };
const rows: Row[] = [];

async function visit(page: Page, route: string, lang: string, vp: readonly [number, number], shot: boolean) {
  const consoleErrors: string[] = [];
  const apiFailures: string[] = [];
  const onConsole = (m: { type(): string; text(): string }) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 200));
  const onResp = (r: { url(): string; status(): number }) => r.url().includes('/api/') && r.status() >= 400 && apiFailures.push(`${r.status()} ${new URL(r.url()).pathname}`);
  page.on('console', onConsole);
  page.on('response', onResp);
  const t0 = Date.now();
  let status = 'ok';
  try {
    await page.goto(route, { waitUntil: 'networkidle', timeout: 30_000 });
  } catch (e) {
    status = `navigation-error: ${(e as Error).message.slice(0, 80)}`;
  }
  const ms = Date.now() - t0;
  const info = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    heading: (document.querySelector('#main h1, main h1, h1')?.textContent ?? '').trim().slice(0, 80),
    dir: document.documentElement.dir || getComputedStyle(document.documentElement).direction,
    hasMain: !!document.querySelector('#main, main'),
  })).catch(() => ({ overflow: -1, heading: '', dir: '', hasMain: false }));
  if (!info.hasMain && status === 'ok') status = 'no-main';
  page.off('console', onConsole);
  page.off('response', onResp);
  const vpName = `${vp[0]}x${vp[1]}`;
  rows.push({ route, lang, viewport: vpName, status, consoleErrors, apiFailures, overflowPx: info.overflow, heading: info.heading, dir: info.dir, ms });
  if (shot || info.overflow > 1 || consoleErrors.length || apiFailures.length || status !== 'ok') {
    await page.screenshot({ path: join(OUT, 'screens', `${lang}-${vpName}-${route.replace(/[^a-z0-9]+/gi, '_') || 'root'}.png`), fullPage: false }).catch(() => {});
  }
}

test('audit UI walk', async ({ browser }) => {
  for (const lang of ['ar', 'en'] as const) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    await useLocale(page, lang);
    await login(page, ACCOUNTS.owner);
    for (const r of ROUTES) await visit(page, r, lang, [1366, 768], r === '/');
    if (lang === 'ar') {
      for (const vp of VIEWPORTS) {
        if (vp[0] === 1366) continue;
        await page.setViewportSize({ width: vp[0], height: vp[1] });
        for (const r of KEY_ROUTES) await visit(page, r, lang, vp, r === '/' || r === '/orders/new');
      }
    }
    await ctx.close();
  }
  const pub = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pp = await pub.newPage();
  await useLocale(pp, 'ar');
  for (const r of PUBLIC) await visit(pp, r, 'ar', [390, 844], r === '/site' || r === '/site/request');
  await pub.close();
  writeFileSync(join(OUT, 'ui-walk-results.json'), JSON.stringify(rows, null, 1));
});
