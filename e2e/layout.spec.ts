import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { login, useLocale } from './helpers';

/** §38: Arabic RTL layouts on phone and tablet — key screens never scroll sideways. */
const SCREENS = ['/', '/orders', '/calendar', '/events', '/inventory', '/purchasing', '/invoices', '/receivables', '/accounting', '/financial-reports', '/reports', '/employees', '/payroll', '/tasks', '/my-work', '/feedback', '/admin/settings'];

test.describe('responsive Arabic (RTL) layouts', () => {
  test.describe.configure({ timeout: 180_000 });

  test('staff screens fit the viewport without horizontal scrolling', async ({ page }) => {
    await useLocale(page, 'ar');
    await login(page, ACCOUNTS.owner);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    for (const path of SCREENS) {
      await page.goto(path);
      await expect(page.locator('#main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId('not-found'), `${path} is not a real screen`).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });

  test('public website fits the viewport in Arabic', async ({ page }) => {
    await useLocale(page, 'ar');
    for (const path of ['/site', '/site/carts', '/site/packages', '/site/faq', '/site/request']) {
      await page.goto(path);
      await expect(page.getByTestId('public-site')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });
});
