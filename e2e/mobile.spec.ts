import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { login, useLocale } from './helpers';

test.describe('mobile layout (Arabic, RTL)', () => {
  test('drawer navigation works on a phone and the layout is RTL', async ({ page }) => {
    await useLocale(page, 'ar');
    await login(page, ACCOUNTS.owner);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByTestId('sidebar')).toBeHidden();
    await page.getByTestId('mobile-menu').click();
    const drawer = page.getByRole('dialog', { name: 'القائمة الرئيسية' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('link', { name: 'المستخدمون' }).click();
    await expect(page.getByRole('heading', { name: 'المستخدمون' })).toBeVisible();
    await expect(drawer).toBeHidden();
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const width = await page.evaluate(() => window.innerWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width + 1);
  });

  test('PWA manifest and service worker are served', async ({ request }) => {
    const manifest = await (await request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ name: 'DIP & JOY', lang: 'ar', dir: 'rtl', display: 'standalone', theme_color: '#8E2C48' });
    expect((await request.get('/sw.js')).status()).toBe(200);
    const res = await request.get('/');
    expect(res.headers()['content-security-policy']).toContain("default-src 'self'");
  });
});
