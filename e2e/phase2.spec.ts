import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/**
 * Phase 2 key flow on the dev branch: customer → duplicate warning → inquiry auto-matched by phone →
 * convert to order → assign cart → hold → conflicting booking rejected → calendar shows the event.
 * Each run uses a unique phone number and a far-future date so runs never collide on the dev database.
 */
const run = Date.now().toString().slice(-7);
const phone = `079${run}`;
const day = new Date(Date.UTC(2031, 0, 1) + (Number(run) % 3000) * 86_400_000).toISOString().slice(0, 10);

test.describe('Phase 2 — CRM & booking', () => {
  test.describe.configure({ timeout: 90_000 });
  test('customer → inquiry → order → hold → conflict rejected', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    const nav = (name: string) => page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name });

    // Setup (owner, via API): a cart type with one unit, unique to this run.
    const type = await apiFromPage(page, 'POST', '/api/cart-types', { code: `e2e-${run}`, nameAr: `عربة اختبار ${run}`, nameEn: `E2E cart ${run}` });
    expect(type.status).toBe(201);
    const unit = await apiFromPage(page, 'POST', '/api/cart-units', { assetCode: `E2E-${run}`, cartTypeId: type.json.item.id });
    expect(unit.status).toBe(201);

    // Customer via the UI, then the duplicate warning on a second attempt with another phone format.
    await nav('Customers').click();
    await page.getByTestId('new-customer').click();
    await page.locator('#cf-name').fill(`E2E Customer ${run}`);
    await page.locator('#cf-phone').fill(phone);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: `E2E Customer ${run}` })).toBeVisible();

    await nav('Customers').click();
    await page.getByTestId('new-customer').click();
    await page.locator('#cf-name').fill('Someone Else');
    await page.locator('#cf-phone').fill(`+962 ${phone.slice(1)}`);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByTestId('duplicate-matches')).toContainText(`E2E Customer ${run}`);
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Inquiry by phone → auto-linked to the customer → convert to an order.
    await nav('Inquiries').click();
    await page.getByTestId('new-inquiry').click();
    await page.locator('#iq-name').fill(`E2E Customer ${run}`);
    await page.locator('#iq-phone').fill(phone);
    await page.locator('#iq-kind').selectOption('booking_request');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('link', { name: `E2E Customer ${run}` })).toBeVisible();
    await page.getByTestId('convert-inquiry').click();
    await page.locator('#cv-start').fill(`${day}T16:00`);
    await page.locator('#cv-end').fill(`${day}T19:00`);
    await page.getByRole('dialog').getByRole('button', { name: 'Convert to order' }).click();
    await expect(page.getByRole('heading', { name: /^DJ-\d{4}-\d{6}$/ })).toBeVisible();
    await expect(page.getByTestId('timeline')).toContainText('Draft');
    const orderUrl = page.url();
    const orderId = orderUrl.split('/').pop()!;

    // Assign the unit (API, deterministic) and hold it from the UI.
    const detail = await apiFromPage(page, 'GET', `/api/orders/${orderId}`);
    const put = await apiFromPage(page, 'PUT', `/api/orders/${orderId}/carts`, { rowVersion: detail.json.order.rowVersion, carts: [{ cartTypeId: type.json.item.id, cartUnitId: unit.json.item.id }] });
    expect(put.status).toBe(200);
    await page.reload();
    await page.getByTestId('hold-carts').click();
    await expect(page.getByTestId('reservations')).toContainText('Hold');

    // A second order for the same unit and time is rejected with a clear message.
    const other = await apiFromPage(page, 'POST', '/api/orders', {
      customerId: detail.json.order.customerId,
      event: { eventDate: day, plannedServiceStartAt: `${day}T17:00:00+03:00`, plannedServiceEndAt: `${day}T20:00:00+03:00` },
      carts: [{ cartTypeId: type.json.item.id, cartUnitId: unit.json.item.id }],
    });
    expect(other.status).toBe(201);
    await page.goto(`/orders/${other.json.order.id}`);
    await page.getByTestId('hold-carts').click();
    await expect(page.getByRole('alert')).toContainText('already booked');

    // Skipping stages is impossible even via the API.
    const skip = await apiFromPage(page, 'POST', `/api/orders/${orderId}/transition`, { to: 'confirmed' });
    expect(skip.json.error.code).toBe('INVALID_TRANSITION');

    // Clean up the conflicting order (cancel with reason, history kept).
    await page.getByTestId('cancel-order').click();
    await page.locator('#confirm-reason').fill('E2E cleanup');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
    await expect(page.getByTestId('timeline')).toContainText('Cancelled');

    // Calendar shows the booked event on its day.
    await page.goto(`/calendar?date=${day}`);
    await expect(page.locator(`[data-date="${day}"]`)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('link', { name: `E2E Customer ${run}` })).toBeVisible();
  });

  test('a driver cannot see customers or orders, and the API refuses', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.driver);
    await expect(page.getByRole('link', { name: 'Customers' })).toHaveCount(0);
    expect((await apiFromPage(page, 'GET', '/api/customers')).status).toBe(403);
    expect((await apiFromPage(page, 'POST', '/api/orders', {})).status).toBe(403);
  });
});
