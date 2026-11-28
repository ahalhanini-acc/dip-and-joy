import { expect, type Page } from '@playwright/test';
import { totp } from '@dj/shared';
import { e2ePassword, e2eTotpSecret } from './env';

export async function useLocale(page: Page, locale: 'ar' | 'en') {
  await page.addInitScript((l) => {
    try {
      if (!sessionStorage.getItem('dj.e2e.locale-set')) {
        localStorage.setItem('dj.locale', l);
        sessionStorage.setItem('dj.e2e.locale-set', '1');
      }
    } catch {
      /* ignore */
    }
  }, locale);
}

export async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(e2ePassword());
  await page.locator('form button[type=submit]').click();
  // Owner/Manager accounts: second step (TOTP) — decision D1.
  const code = page.locator('#mfa-code');
  const main = page.locator('#main');
  await expect(code.or(main)).toBeVisible({ timeout: 20_000 });
  if (await code.isVisible()) {
    await code.fill(await totp(e2eTotpSecret()));
    await page.locator('form button[type=submit]').click();
  }
  // Login = PBKDF2 + several Neon round trips from this machine (measured 0.85–1.6 s, plus /me ~0.6 s);
  // the default 5 s expect timeout was hit once under a latency spike, so allow 20 s here.
  await expect(page.locator('#main')).toBeVisible({ timeout: 20_000 });
}

/** Call the API from the page context with the browser's own session cookie (proves backend enforcement). */
export async function apiFromPage(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ method, path, body }) => {
      const res = await fetch(path, {
        method,
        headers: { 'X-DJ-Request': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
    { method, path, body },
  );
}
