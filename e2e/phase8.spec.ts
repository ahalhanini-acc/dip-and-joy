import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 8 key flows: anonymous visitor requests a quote → staff are notified and see it in CRM. */
const run = Date.now().toString().slice(-7);

test.describe('Phase 8 — public website & notifications', () => {
  test.describe.configure({ timeout: 120_000 });

  test('visitor sends a quote request; staff get a notification and see the submission', async ({ page, browser }) => {
    // DEV only: repeated local runs share one IP, so lift the per-hour limit for this run (audited setting change).
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    expect((await apiFromPage(page, 'PATCH', '/api/settings', { values: { 'engagement.public_quote_requests_per_hour': 100 }, reason: 'E2E run on the dev branch' })).status).toBe(200);
    const before = (await apiFromPage(page, 'GET', '/api/notifications')).json.unread as number;

    const visitor = await browser.newContext();
    const v = await visitor.newPage();
    await useLocale(v, 'en');
    await v.goto('/site');
    await expect(v.getByTestId('public-site')).toBeVisible();
    await expect(v.getByRole('heading', { level: 1 })).toContainText('Dessert carts');
    await v.getByRole('link', { name: 'Request a quote' }).first().click();
    await v.getByLabel('Your name').fill(`Visitor ${run}`);
    await v.getByLabel('Phone').fill('0791234567');
    await v.getByLabel('Number of guests').fill('60');
    await v.getByLabel('City').fill('Amman');
    await v.waitForTimeout(3200); // humans take a few seconds; instant submissions are treated as spam
    await v.getByRole('button', { name: 'Send request' }).click();
    await expect(v.getByTestId('quote-thanks')).toContainText('INQ-');
    const reference = ((await v.getByTestId('quote-thanks').textContent()) ?? '').match(/INQ-[\w-]+/)![0];
    // the public site data never exposes prices, costs or margins
    const siteJson = await v.evaluate(async () => (await fetch('/api/public/site')).text());
    for (const s of ['standardCost', 'basePrice', 'margin', 'estimatedCost']) expect(siteJson).not.toContain(s);
    await visitor.close();

    await page.goto('/website');
    await page.getByRole('tab', { name: 'Website requests' }).click();
    await expect(page.getByTestId('website-submissions')).toContainText(reference);
    await page.reload();
    await expect.poll(async () => (await apiFromPage(page, 'GET', '/api/notifications')).json.unread as number).toBeGreaterThan(before);
    await page.getByTestId('notification-bell').click();
    await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(`Visitor ${run}`);
  });
});
