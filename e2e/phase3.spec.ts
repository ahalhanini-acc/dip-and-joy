import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 3 key flow: package → quantities → quotation → send → customer accepts on the public link → order confirmed. */
const run = Date.now().toString().slice(-7);
const day = new Date(Date.UTC(2032, 0, 1) + (Number(run) % 3000) * 86_400_000).toISOString().slice(0, 10);

test.describe('Phase 3 — quotations & customer approval', () => {
  test.describe.configure({ timeout: 120_000 });

  test('build, send and accept a quotation; the public page never shows internal costs', async ({ page, browser }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);

    // Catalog setup (API): product → recipe (active) → package (active), cart, customer, order.
    const units = (await apiFromPage(page, 'GET', '/api/units')).json.units as { code: string; id: string }[];
    const u = Object.fromEntries(units.map((x) => [x.code, x.id]));
    const cats = (await apiFromPage(page, 'GET', '/api/product-categories')).json.items as { code: string; id: string }[];
    const product = await apiFromPage(page, 'POST', '/api/products', { sku: `E2E-CH-${run}`, categoryId: cats.find((c) => c.code === 'chocolate')!.id, nameAr: `شوكولاتة ${run}`, nameEn: `Chocolate ${run}`, purchaseUnitId: u.kg, inventoryUnitId: u.kg, recipeUnitId: u.g, standardCost: '5.000' });
    expect(product.status).toBe(201);
    const recipe = await apiFromPage(page, 'POST', '/api/recipes', { code: `e2e-r-${run}`, nameAr: `وصفة ${run}`, nameEn: `Recipe ${run}`, version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId: product.json.item.id, quantity: '40', unitId: u.g }] } });
    const rv = (await apiFromPage(page, 'GET', `/api/recipes/${recipe.json.item.id}`)).json.versions[0].id;
    await apiFromPage(page, 'POST', `/api/recipe-versions/${rv}/activate`);
    const type = await apiFromPage(page, 'POST', '/api/cart-types', { code: `e2e3-${run}`, nameAr: `عربة ${run}`, nameEn: `Cart ${run}` });
    const unit = await apiFromPage(page, 'POST', '/api/cart-units', { assetCode: `E2E3-${run}`, cartTypeId: type.json.item.id });
    const pkg = await apiFromPage(page, 'POST', '/api/packages', { code: `e2e-p-${run}`, nameAr: `باقة ${run}`, nameEn: `Package ${run}`, cartTypeId: type.json.item.id, version: { pricingMethod: 'package', durationMinutes: 120, staffCount: 1, price: '250.000', items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } });
    const pv = (await apiFromPage(page, 'GET', `/api/packages/${pkg.json.item.id}`)).json.versions[0].id;
    await apiFromPage(page, 'POST', `/api/package-versions/${pv}/activate`);
    const customer = await apiFromPage(page, 'POST', '/api/customers', { fullName: `Quote E2E ${run}`, phonePrimary: `078${run}` });
    const order = await apiFromPage(page, 'POST', '/api/orders', { customerId: customer.json.customer.id, guestCount: 50, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T18:00:00+03:00` }, carts: [{ cartTypeId: type.json.item.id, cartUnitId: unit.json.item.id }] });
    const orderId = order.json.order.id as string;

    // UI: attach the package → quantities appear (40 g × 50 guests = 2000 g) → hold → build quotation.
    await page.goto(`/orders/${orderId}`);
    await page.getByTestId('package-select').selectOption(pv);
    await expect(page.getByTestId('order-items')).toContainText('2000.0000 g');
    await expect(page.getByTestId('costing')).toContainText('10.000'); // 2 kg × 5.000 — internal only
    await page.getByTestId('hold-carts').click();
    await expect(page.getByTestId('reservations')).toContainText('Hold');
    await page.getByTestId('build-quote').click();
    await expect(page.getByTestId('quote-preview')).toContainText('250.000');
    await page.getByTestId('create-quote').click();
    await expect(page.getByTestId('quote-versions')).toContainText('v1');
    await page.getByTestId('send-quote-1').click();
    const url = (await page.getByTestId('quote-link').textContent())!.trim();
    expect(url).toMatch(/\/q\/[A-Za-z0-9_-]{43}$/);
    await page.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByTestId('timeline')).toContainText('Awaiting customer approval');

    // Customer: fresh browser, no account.
    const customerCtx = await browser.newContext({ locale: 'ar-JO', timezoneId: 'Asia/Amman' });
    const cp = await customerCtx.newPage();
    await cp.goto(url);
    await expect(cp.getByTestId('quotation-document')).toContainText('250.000');
    const text = (await cp.getByTestId('quotation-document').textContent()) ?? '';
    expect(text).not.toContain('10.000'); // internal cost never shown
    await cp.locator('#pq-name').fill(`Quote E2E ${run}`);
    await cp.getByTestId('accept-quote').click();
    await expect(cp.getByText('تم تأكيد موافقتك')).toBeVisible();
    await customerCtx.close();

    // Staff: order confirmed and the hold became a confirmed reservation.
    await page.reload();
    await expect(page.getByTestId('timeline')).toContainText('Confirmed');
    await expect(page.getByTestId('reservations')).toContainText('Confirmed');
  });
});
