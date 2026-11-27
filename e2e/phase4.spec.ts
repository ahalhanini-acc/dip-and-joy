import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 4 key flow: PO (owner) → approval (second person) → receive in UI → stock + ledger updated. */
const run = Date.now().toString().slice(-7);

test.describe('Phase 4 — purchasing & inventory', () => {
  test.describe.configure({ timeout: 120_000 });

  test('purchase order → approval by another person → receipt → stock and ledger', async ({ page, browser }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    const units = Object.fromEntries(((await apiFromPage(page, 'GET', '/api/units')).json.units as { code: string; id: string }[]).map((x) => [x.code, x.id]));
    const cats = (await apiFromPage(page, 'GET', '/api/product-categories')).json.items as { code: string; id: string }[];
    const product = await apiFromPage(page, 'POST', '/api/products', { sku: `E2E-P4-${run}`, categoryId: cats.find((c) => c.code === 'fruits')!.id, nameAr: `موز ${run}`, nameEn: `Bananas ${run}`, purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, minStock: '1' });
    const supplier = await apiFromPage(page, 'POST', '/api/suppliers', { code: `E2E-S-${run}`, name: `E2E Supplier ${run}` });
    const po = await apiFromPage(page, 'POST', '/api/purchase-orders', { supplierId: supplier.json.item.id, orderDate: '2026-12-01', lines: [{ productId: product.json.item.id, quantity: '12', unitId: units.kg, unitPrice: '1.250' }] });
    expect(po.status).toBe(201);
    expect((await apiFromPage(page, 'POST', `/api/purchase-orders/${po.json.item.id}/approve`)).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    const gmCtx = await browser.newContext();
    const gmPage = await gmCtx.newPage();
    await useLocale(gmPage, 'en');
    await login(gmPage, ACCOUNTS.gm);
    expect((await apiFromPage(gmPage, 'POST', `/api/purchase-orders/${po.json.item.id}/approve`)).status).toBe(200);
    await gmCtx.close();

    await page.goto('/purchasing');
    await page.getByRole('tab', { name: 'Orders' }).click();
    const row = page.getByTestId('po-table').getByRole('row', { name: new RegExp(po.json.item.number) });
    await row.getByTestId('receive-po').click();
    await page.getByRole('dialog').getByLabel('Batch no.').fill(`LOT-${run}`);
    await page.getByRole('dialog').getByLabel('Expiry date').fill('2031-01-15');
    await page.getByRole('dialog').getByRole('button', { name: 'Receive goods' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(row).toContainText('Received');

    await page.goto('/inventory');
    await expect(page.getByTestId('stock-table').getByRole('row', { name: new RegExp(`Bananas ${run}`) })).toContainText('12.0000 kg');
    await page.getByRole('tab', { name: 'Movements' }).click();
    await expect(page.getByTestId('movements-table')).toContainText('Purchase receipt');
  });
});
