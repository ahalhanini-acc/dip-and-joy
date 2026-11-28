import { totp } from '@dj/shared';
import { expect, test } from '@playwright/test';
import { ACCOUNTS, e2ePassword, e2eTotpSecret } from './env';
import { apiFromPage, login, useLocale } from './helpers';

test.describe('Phase 9 — two-step verification, reports, offline drafts', () => {
  test.describe.configure({ timeout: 120_000 });

  test('Owner login requires the authenticator code; a wrong code is rejected', async ({ page }) => {
    await useLocale(page, 'en');
    await page.goto('/login');
    await page.locator('#email').fill(ACCOUNTS.gm2);
    await page.locator('#password').fill(e2ePassword());
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('#mfa-code')).toBeVisible({ timeout: 20_000 });
    await page.locator('#mfa-code').fill('000000');
    await page.locator('form button[type=submit]').click();
    await expect(page.getByRole('alert')).toContainText(/wrong or expired/i);
    await page.locator('#mfa-code').fill(await totp(e2eTotpSecret()));
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('#main')).toBeVisible({ timeout: 20_000 });
  });

  test('management reports render and export CSV', async ({ page, browser }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    await page.goto('/reports');
    await expect(page.getByTestId('report-sales')).toBeVisible();
    const href = await page.getByTestId('csv-export').first().getAttribute('href');
    expect(href).toContain('format=csv');
    const csv = await page.evaluate(async (u) => { const r = await fetch(u!); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; }, href);
    expect(csv.status).toBe(200);
    expect(csv.type).toContain('text/csv');
    expect(csv.text).toContain('month,net_revenue');
    await page.getByRole('tab', { name: 'Event profitability' }).click();
    await expect(page.getByTestId('report-event-profitability')).toBeVisible();
    // A driver has no report keys: the API refuses, even when called directly.
    const dctx = await browser.newContext();
    const driver = await dctx.newPage();
    await useLocale(driver, 'en');
    await login(driver, ACCOUNTS.driver);
    expect((await apiFromPage(driver, 'GET', '/api/reports/sales')).status).toBe(403);
    expect((await apiFromPage(driver, 'GET', '/api/reports/sales?format=csv')).status).toBe(403);
    await dctx.close();
  });

  test('a half-filled form survives a reload as an on-device draft (never posted offline)', async ({ page }) => {
    await useLocale(page, 'en');
    await page.goto('/site/request');
    await page.getByLabel('Your name').fill('Draft Visitor');
    await page.getByLabel('City').fill('Zarqa');
    await page.reload();
    await expect(page.getByTestId('draft-restored')).toBeVisible();
    await expect(page.getByLabel('Your name')).toHaveValue('Draft Visitor');
    await expect(page.getByLabel('City')).toHaveValue('Zarqa');
  });
});
