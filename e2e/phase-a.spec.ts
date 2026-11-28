import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/**
 * DJ-AUDIT-0005 regression: two direct goods receipts recorded one after the other in the same browser tab must
 * BOTH reach the stock (the dialog used to reuse one idempotency key, so the second receipt was silently dropped).
 */
const run = Date.now().toString().slice(-7);

async function directReceipt(page: Page, sku: string, quantity: string, batch: string) {
  await page.getByRole('button', { name: 'Direct receipt (no purchase order)' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Supplier').selectOption({ label: `E2E PA Supplier ${run}` });
  await d.getByLabel('Product').selectOption({ label: `${sku} · E2E PA Sugar ${run}` });
  await d.getByLabel('Quantity').fill(quantity);
  await d.getByLabel('Unit', { exact: true }).selectOption({ label: 'kg' });
  await d.getByLabel('Unit cost').fill('1.500');
  await d.getByLabel('Batch no.').fill(batch);
  await d.getByLabel('Expiry date').fill('2031-02-01');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toBeHidden();
}

test('two direct goods receipts in one session are both recorded (DJ-AUDIT-0005)', async ({ page }) => {
  test.setTimeout(120_000);
  await useLocale(page, 'en');
  await login(page, ACCOUNTS.owner);
  const units = Object.fromEntries(((await apiFromPage(page, 'GET', '/api/units')).json.units as { code: string; id: string }[]).map((x) => [x.code, x.id]));
  const cats = (await apiFromPage(page, 'GET', '/api/product-categories')).json.items as { code: string; id: string }[];
  const sku = `E2E-PA-${run}`;
  const product = await apiFromPage(page, 'POST', '/api/products', { sku, categoryId: cats.find((c) => c.code === 'chocolate')!.id, nameAr: `سكر ${run}`, nameEn: `E2E PA Sugar ${run}`, purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g });
  expect(product.status).toBe(201);
  expect((await apiFromPage(page, 'POST', '/api/suppliers', { code: `E2E-PA-S-${run}`, name: `E2E PA Supplier ${run}` })).status).toBe(201);

  await page.goto('/purchasing');
  await page.getByRole('tab', { name: 'Receipts' }).click();
  await directReceipt(page, sku, '4', `PA-A-${run}`);
  await directReceipt(page, sku, '6', `PA-B-${run}`);

  const bal = ((await apiFromPage(page, 'GET', '/api/inventory/balances')).json.items as { productId: string; warehouse: string }[]).find((b) => b.productId === product.json.item.id);
  expect(bal?.warehouse).toBe('10.0000');
});
