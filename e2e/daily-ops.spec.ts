import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/**
 * Daily operations (PR #12) in the real app: supplies rules page, supplies card on the event page, cart availability
 * in the calendar, automatic-message settings. DEV branch only. Screenshots go to test-results/ (gitignored).
 */
const run = Date.now().toString().slice(-6);
const shots = process.env.DJ_SHOTS ?? 'test-results/daily-ops';

test.describe('Daily operations', () => {
  test.describe.configure({ timeout: 180_000 });

  test('supplies rules → event supplies list → calendar availability → settings', async ({ page }) => {
    await useLocale(page, 'ar');
    await login(page, ACCOUNTS.owner);

    // Data for this run: a cart type with 2 units, a customer, an order for 80 guests on unit 1, held.
    const type = await apiFromPage(page, 'POST', '/api/cart-types', { code: `do${run}`, nameAr: `عربة الفحص ${run}`, nameEn: `Check cart ${run}`, setupMinutes: 30, cleanupMinutes: 30 });
    expect(type.status, JSON.stringify(type.json)).toBe(201);
    const typeId = type.json.item.id as string;
    const u1 = (await apiFromPage(page, 'POST', '/api/cart-units', { assetCode: `DO-${run}-1`, cartTypeId: typeId })).json.item.id as string;
    expect((await apiFromPage(page, 'POST', '/api/cart-units', { assetCode: `DO-${run}-2`, cartTypeId: typeId })).status).toBe(201);
    const cust = (await apiFromPage(page, 'POST', '/api/customers', { fullName: `عميل الفحص ${run}`, phonePrimary: `0791${run}` })).json.customer.id as string;
    const day = '2027-02-17';
    const order = await apiFromPage(page, 'POST', '/api/orders', { customerId: cust, guestCount: 80, event: { eventDate: day, plannedServiceStartAt: `${day}T17:00:00+03:00`, plannedServiceEndAt: `${day}T20:00:00+03:00` }, carts: [{ cartTypeId: typeId, cartUnitId: u1 }] });
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    const orderId = order.json.order.id as string;
    expect((await apiFromPage(page, 'POST', `/api/orders/${orderId}/hold`)).status).toBe(200);

    // 1) Supplies rules page: add a rule through the form.
    await page.goto('/supply-rules');
    await page.getByRole('button', { name: 'قاعدة جديدة' }).click();
    await page.locator('#sr-ar').fill(`كاسات ${run}`);
    await page.locator('#sr-en').fill(`Cups ${run}`);
    await page.locator('#sr-uar').fill('حبة');
    await page.locator('#sr-uen').fill('pcs');
    await page.locator('#sr-qty').fill('1');
    await page.locator('#sr-extra').fill('10');
    await page.locator('#sr-cart').selectOption(typeId);
    await page.getByRole('button', { name: 'حفظ' }).click();
    await expect(page.getByRole('cell', { name: `كاسات ${run}` })).toBeVisible();
    await page.screenshot({ path: `${shots}/1-supply-rules.png`, fullPage: true });

    // 2) Event page: the supplies card shows 80 guests × 1 cup + 10% = 88.
    await page.goto(`/events/${orderId}`);
    const card = page.getByTestId('supplies-card');
    await expect(card).toContainText('80');
    await expect(card).toContainText(`كاسات ${run}`);
    await expect(card).toContainText('88 حبة');
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: `${shots}/2-event-supplies.png` });

    // 3) Calendar: that day shows free carts; the selected-day panel lists the cart type with 1 of 2 free.
    await page.goto(`/calendar?date=${day}`);
    await expect(page.locator(`[data-date="${day}"] [data-testid="cart-availability"]`)).toBeVisible();
    await expect(page.getByText(`عربة الفحص ${run}`)).toBeVisible();
    await expect(page.locator('li', { hasText: `عربة الفحص ${run}` })).toContainText('متاح 1 من 2');
    await page.screenshot({ path: `${shots}/3-calendar.png`, fullPage: true });

    // 4) Settings: the automatic messages are there and OFF by default.
    await page.goto('/admin/settings');
    const reminder = page.locator('#setting-engagement\\.auto_reminder_enabled');
    await expect(reminder).toBeVisible({ timeout: 15_000 });
    await expect(reminder).toHaveAttribute('aria-checked', 'false');
    await reminder.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/4-settings.png`, fullPage: true });

    // Tidy the dev data: release the hold, remove the rule (soft delete, audited).
    const rules = (await apiFromPage(page, 'GET', '/api/supply-rules')).json.items as { id: string; nameEn: string }[];
    const mine = rules.find((r) => r.nameEn === `Cups ${run}`)!;
    expect((await apiFromPage(page, 'POST', `/api/supply-rules/${mine.id}/delete`, { reason: 'E2E run cleanup' })).status).toBe(200);
    const res = (await apiFromPage(page, 'GET', `/api/reservations?orderId=${orderId}&active=true`)).json.items as { id: string }[];
    for (const r of res) expect((await apiFromPage(page, 'POST', `/api/reservations/${r.id}/release`, { reason: 'E2E run cleanup' })).status).toBe(200);
  });
});
