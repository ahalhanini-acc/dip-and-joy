import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 5 key flow: scheduled order → prepare → issue → checklist → execute → returns → reconcile → second-person close. */
const run = Date.now().toString().slice(-7);
const day = `2031-${String((Number(run) % 12) + 1).padStart(2, '0')}-${String((Number(run) % 27) + 1).padStart(2, '0')}`;

test.describe('Phase 5 — event execution', () => {
  test.describe.configure({ timeout: 180_000 });

  test('full event execution with returns reconciliation and four-eyes closure', async ({ page, browser }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    const call = (m: string, p: string, b?: unknown) => apiFromPage(page, m, p, b);
    const units = Object.fromEntries(((await call('GET', '/api/units')).json.units as { code: string; id: string }[]).map((x) => [x.code, x.id]));
    const cats = (await call('GET', '/api/product-categories')).json.items as { code: string; id: string }[];
    const product = (await call('POST', '/api/products', { sku: `E2E-P5-${run}`, categoryId: cats.find((c) => c.code === 'chocolate')!.id, nameAr: `شوكولاتة ${run}`, nameEn: `Choc ${run}`, purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, standardCost: '4' })).json.item.id;
    const supplier = (await call('POST', '/api/suppliers', { code: `E2E-S5-${run}`, name: `Supplier ${run}` })).json.item.id;
    expect((await call('POST', '/api/goods-receipts', { supplierId: supplier, receivedAt: new Date().toISOString(), idempotencyKey: `e2e-p5-${run}`, lines: [{ productId: product, quantity: '5', unitId: units.kg, unitCost: '4', batchNumber: `L5-${run}` }] })).status).toBe(201);
    const recipe = (await call('POST', '/api/recipes', { code: `e2e-r5-${run}`, nameAr: 'فوندو', nameEn: 'Fondue', version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId: product, quantity: '100', unitId: units.g }] } })).json.item.id;
    const rv = (await call('GET', `/api/recipes/${recipe}`)).json.versions[0].id;
    await call('POST', `/api/recipe-versions/${rv}/activate`);
    const cartType = (await call('POST', '/api/cart-types', { code: `e2e-ct5-${run}`, nameAr: 'عربة', nameEn: `Cart ${run}` })).json.item.id;
    const unit = (await call('POST', '/api/cart-units', { assetCode: `E2E5-${run}`, cartTypeId: cartType })).json.item.id;
    const pkg = (await call('POST', '/api/packages', { code: `e2e-p5-${run}`, nameAr: 'باقة', nameEn: 'Package', cartTypeId: cartType, version: { pricingMethod: 'package', durationMinutes: 120, staffCount: 1, price: '200.000', items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } })).json.item.id;
    const pv = (await call('GET', `/api/packages/${pkg}`)).json.versions[0].id;
    await call('POST', `/api/package-versions/${pv}/activate`);
    expect((await call('POST', '/api/checklist-templates', { code: `e2e-dep-${run}`, cartTypeId: cartType, stage: 'departure', nameAr: 'المغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل', labelEn: 'Cart loaded', itemType: 'checkbox' }] })).status).toBe(201);
    const customer = (await call('POST', '/api/customers', { fullName: `E2E Event ${run}`, phonePrimary: `079${run}` })).json.customer.id;
    const order = (await call('POST', '/api/orders', { customerId: customer, guestCount: 10, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T18:00:00+03:00` }, carts: [{ cartTypeId: cartType, cartUnitId: unit }] })).json.order;
    await call('PUT', `/api/order-carts/${order.carts[0].id}/packages`, { packageVersionIds: [pv] });
    await call('POST', `/api/orders/${order.id}/hold`);
    const q = await call('POST', `/api/orders/${order.id}/quotations`, { pricingMethod: 'package' });
    const token = (await call('POST', `/api/quotation-versions/${q.json.version.id}/send`)).json.url.split('/q/')[1];
    expect((await call('POST', `/api/public/quotations/${token}/accept`, { name: `E2E Event ${run}` })).status).toBe(200);
    expect((await call('POST', `/api/orders/${order.id}/transition`, { to: 'scheduled' })).status).toBe(200);

    await page.goto(`/events/${order.id}`);
    const actions = page.getByTestId('event-actions');
    await actions.getByRole('button', { name: 'Start preparation' }).click();
    await actions.getByRole('button', { name: 'Calculate materials' }).click();
    await expect(page.getByTestId('event-materials')).toContainText('1.0000');
    await actions.getByTestId('issue-materials').click();
    await expect(page.getByTestId('event-materials').getByRole('row').nth(1)).toContainText(/1\.0000.*1\.0000/);
    await actions.getByRole('button', { name: 'Create checklists' }).click();
    await page.getByTestId('checklist-departure').getByRole('button', { name: 'Done' }).click();
    await actions.getByRole('button', { name: 'Ready for departure' }).click();
    for (const e of ['departed', 'arrived', 'service_started', 'service_ended', 'returning', 'returned']) {
      await actions.getByTestId(`exec-${e}`).click();
      await expect(actions.getByTestId(`exec-${e}`)).toBeHidden();
    }
    const form = page.getByTestId('returns-form');
    await form.getByLabel(`Usable return E2E-P5-${run}`).fill('0.3');
    await form.getByLabel(`Consumed E2E-P5-${run}`).fill('0.6');
    await form.getByLabel(`Wasted E2E-P5-${run}`).fill('0.1');
    await form.getByRole('button', { name: 'Record returns' }).click();
    // Posting returns writes stock movements + their journal entries in one transaction (several Neon round trips).
    await expect(page.getByTestId('event-materials')).toContainText('Reconciled', { timeout: 30_000 });
    await actions.getByRole('button', { name: 'Submit reconciliation' }).click();
    await expect(actions.getByRole('button', { name: 'Approve & close' })).toBeVisible();
    // the submitter cannot close it
    expect((await call('POST', `/api/events/${order.id}/approve`)).json.error.code).toBe('APPROVER_MUST_DIFFER');

    const gmCtx = await browser.newContext();
    const gmPage = await gmCtx.newPage();
    await useLocale(gmPage, 'en');
    await login(gmPage, ACCOUNTS.gm);
    await gmPage.goto(`/events/${order.id}`);
    await gmPage.getByTestId('event-actions').getByRole('button', { name: 'Approve & close' }).click();
    await expect(gmPage.locator('[data-status="operationally_closed"]')).toBeVisible();
    await gmCtx.close();
    const bal = (await call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === product);
    expect(bal.warehouse).toBe('4.3000');
    expect(bal.eventCustody).toBe('0.0000');
  });
});
