import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/**
 * §38 lifecycle against the running Worker + Neon DEV: website request → booking → execution →
 * reconciliation → invoice → payments → reports, with UI checkpoints on the screens staff use.
 * (The same 27 steps are asserted rule by rule in apps/worker/test/lifecycle.test.ts.)
 */
const run = Date.now().toString().slice(-7);
const day = `2032-${String((Number(run) % 12) + 1).padStart(2, '0')}-${String((Number(run) % 27) + 1).padStart(2, '0')}`;

test.describe('§38 full lifecycle (browser)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('website request to fully paid, closed, profitable event', async ({ page, browser }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    const call = (m: string, p: string, b?: unknown) => apiFromPage(page, m, p, b);
    const ok = async (m: string, p: string, b?: unknown, status = [200, 201]) => { const r = await call(m, p, b); expect(status, `${m} ${p}: ${JSON.stringify(r.json)}`).toContain(r.status); return r.json; };
    await ok('PATCH', '/api/settings', { values: { 'engagement.public_quote_requests_per_hour': 100 }, reason: 'E2E run on the dev branch' });

    // 1. visitor request (anonymous browser)
    const visitor = await browser.newContext();
    const v = await visitor.newPage();
    await useLocale(v, 'en');
    await v.goto('/site/request');
    await v.getByLabel('Your name').fill(`Lifecycle ${run}`);
    await v.getByLabel('Phone').fill(`077${run}`);
    await v.getByLabel('Number of guests').fill('20');
    await v.waitForTimeout(3200);
    await v.getByRole('button', { name: 'Send request' }).click();
    const reference = ((await v.getByTestId('quote-thanks').textContent()) ?? '').match(/INQ-[\w-]+/)![0];
    await visitor.close();

    // master data for this run
    const units = Object.fromEntries(((await ok('GET', '/api/units')).units as { code: string; id: string }[]).map((x) => [x.code, x.id]));
    const cats = (await ok('GET', '/api/product-categories')).items as { code: string; id: string }[];
    const product = (await ok('POST', '/api/products', { sku: `E2E-L-${run}`, categoryId: cats.find((c) => c.code === 'chocolate')!.id, nameAr: `شوكولاتة ${run}`, nameEn: `Choc ${run}`, purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, standardCost: '4' })).item.id;
    const supplier = (await ok('POST', '/api/suppliers', { code: `E2E-LS-${run}`, name: `Supplier ${run}` })).item.id;
    await ok('POST', '/api/goods-receipts', { supplierId: supplier, receivedAt: new Date().toISOString(), idempotencyKey: `e2e-l-${run}`, lines: [{ productId: product, quantity: '5', unitId: units.kg, unitCost: '4', batchNumber: `LL-${run}` }] });
    const recipe = (await ok('POST', '/api/recipes', { code: `e2e-lr-${run}`, nameAr: 'فوندو', nameEn: 'Fondue', version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId: product, quantity: '100', unitId: units.g }] } })).item.id;
    const rv = (await ok('GET', `/api/recipes/${recipe}`)).versions[0].id;
    await ok('POST', `/api/recipe-versions/${rv}/activate`);
    const cartType = (await ok('POST', '/api/cart-types', { code: `e2e-lc-${run}`, nameAr: 'عربة', nameEn: `Cart ${run}` })).item.id;
    const unit = (await ok('POST', '/api/cart-units', { assetCode: `E2EL-${run}`, cartTypeId: cartType })).item.id;
    const pkg = (await ok('POST', '/api/packages', { code: `e2e-lp-${run}`, nameAr: 'باقة', nameEn: 'Package', cartTypeId: cartType, version: { pricingMethod: 'package', durationMinutes: 120, staffCount: 1, price: '250.000', items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } })).item.id;
    const pv = (await ok('GET', `/api/packages/${pkg}`)).versions[0].id;
    await ok('POST', `/api/package-versions/${pv}/activate`);
    await ok('POST', '/api/checklist-templates', { code: `e2e-ld-${run}`, cartTypeId: cartType, stage: 'departure', nameAr: 'المغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل', labelEn: 'Loaded', itemType: 'checkbox' }] });
    const cash = ((await ok('GET', '/api/payment-methods')).methods as { code: string; id: string }[]).find((m) => m.code === 'cash')!.id;

    // 2–9. inquiry → customer → order → quotation → acceptance → deposit → scheduled
    const inquiry = ((await ok('GET', '/api/website/submissions')).items as { id: string; reference: string }[]).find((x) => x.reference === reference)!;
    const customer = (await ok('POST', '/api/customers', { fullName: `Lifecycle ${run}`, phonePrimary: `077${run}`, whatsappConsent: true })).customer.id;
    await ok('PATCH', `/api/inquiries/${inquiry.id}`, { customerId: customer });
    const order = (await ok('POST', `/api/inquiries/${inquiry.id}/convert`, { guestCount: 20, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T18:00:00+03:00` }, carts: [{ cartTypeId: cartType, cartUnitId: unit }] })).order;
    const detail = (await ok('GET', `/api/orders/${order.id}`)).order;
    await ok('PUT', `/api/order-carts/${detail.carts[0].id}/packages`, { packageVersionIds: [pv] });
    await ok('POST', `/api/orders/${order.id}/hold`);
    const q = (await ok('POST', `/api/orders/${order.id}/quotations`, { pricingMethod: 'package' })).version;
    const token = (await ok('POST', `/api/quotation-versions/${q.id}/send`)).url.split('/q/')[1];
    await ok('POST', `/api/public/quotations/${token}/accept`, { name: `Lifecycle ${run}` });
    const deposit = (await ok('POST', '/api/payments', { idempotencyKey: `e2e-ld-${run}`, kind: 'deposit', customerId: customer, orderId: order.id, paymentMethodId: cash, amount: '75.000' })).paymentId;
    await ok('POST', `/api/orders/${order.id}/transition`, { to: 'scheduled' });

    // 12–18. execution in the Events UI
    await page.goto(`/events/${order.id}`);
    const actions = page.getByTestId('event-actions');
    await actions.getByRole('button', { name: 'Start preparation' }).click();
    await actions.getByRole('button', { name: 'Calculate materials' }).click();
    await actions.getByTestId('issue-materials').click();
    await expect(page.getByTestId('event-materials').getByRole('row').nth(1)).toContainText(/2\.0000.*2\.0000/);
    await actions.getByRole('button', { name: 'Create checklists' }).click();
    await actions.getByRole('button', { name: 'Ready for departure' }).click();
    await actions.getByTestId('exec-departed').click();
    await expect(page.getByRole('alert')).toBeVisible(); // 13. checklist incomplete → departure refused
    await page.getByTestId('checklist-departure').getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('checklist-departure').getByRole('button', { name: 'Done' })).toBeHidden({ timeout: 30_000 });
    for (const e of ['departed', 'arrived', 'service_started', 'service_ended', 'returning', 'returned']) {
      await actions.getByTestId(`exec-${e}`).click();
      await expect(actions.getByTestId(`exec-${e}`)).toBeHidden({ timeout: 30_000 });
    }
    const form = page.getByTestId('returns-form');
    await form.getByLabel(`Usable return E2E-L-${run}`).fill('0.2');
    await form.getByLabel(`Consumed E2E-L-${run}`).fill('1.7');
    await form.getByLabel(`Wasted E2E-L-${run}`).fill('0.1');
    await form.getByRole('button', { name: 'Record returns' }).click();
    await expect(page.getByTestId('event-materials')).toContainText('Reconciled', { timeout: 30_000 });
    await actions.getByRole('button', { name: 'Submit reconciliation' }).click();
    await expect(actions.getByRole('button', { name: 'Approve & close' })).toBeVisible();

    // 19. a second manager approves
    const gmCtx = await browser.newContext();
    const gmPage = await gmCtx.newPage();
    await useLocale(gmPage, 'en');
    await login(gmPage, ACCOUNTS.gm);
    await gmPage.goto(`/events/${order.id}`);
    await gmPage.getByTestId('event-actions').getByRole('button', { name: 'Approve & close' }).click();
    await expect(gmPage.locator('[data-status="operationally_closed"]')).toBeVisible();
    await gmCtx.close();

    // 20–24. invoice + deposit + partial + final payment (Invoice UI)
    const invoice = (await ok('POST', `/api/orders/${order.id}/invoice`)).invoice.id;
    await page.goto(`/invoices/${invoice}`);
    await page.getByTestId('invoice-actions').getByRole('button', { name: 'Issue invoice' }).click();
    await expect(page.locator('[data-status="issued"]')).toBeVisible();
    await ok('POST', `/api/payments/${deposit}/allocate`, { invoiceId: invoice, amount: '75.000' });
    await page.reload();
    await expect(page.getByTestId('invoice-outstanding')).toContainText('175.000');
    const pay = async (amount: string) => {
      await page.getByTestId('invoice-actions').getByTestId('record-payment').click();
      const d = page.getByRole('dialog');
      await d.getByLabel('Method').selectOption({ label: 'Cash' });
      await d.getByLabel('Amount').fill(amount);
      await d.getByRole('button', { name: 'Save' }).click();
      await expect(d).toBeHidden();
    };
    await pay('100.000');
    await expect(page.getByTestId('invoice-outstanding')).toContainText('75.000');
    await pay('75.000');
    await expect(page.locator('[data-status="paid"]')).toBeVisible();

    // 21 + 25. order closed & paid; profitability reconciles; statements balance
    await page.goto(`/orders/${order.id}`);
    await expect(page.locator('[data-status="operationally_closed"]').first()).toBeVisible();
    await expect(page.locator('[data-status="fully_paid"]').first()).toBeVisible();
    const prof = ((await ok('GET', `/api/reports/event-profitability?from=${day}&to=${day}`)).events as { orderId: string; revenue: string; materials: string; waste: string; profit: string }[]).find((e) => e.orderId === order.id)!;
    expect(prof).toMatchObject({ revenue: '250.000', materials: '6.800', waste: '0.400', profit: '242.800' });
    expect((await ok('GET', '/api/reports/trial-balance')).balanced).toBe(true);
    expect((await ok('GET', '/api/reports/balance-sheet')).balanced).toBe(true);

    // 26. feedback link — WhatsApp is not configured on DEV: never "sent", manual link offered instead
    const link = (await ok('POST', `/api/orders/${order.id}/feedback-link`)).url as string;
    const msg = await ok('POST', '/api/whatsapp/messages', { idempotencyKey: `e2e-wa-${run}`, customerId: customer, text: `Please rate us: ${link}` });
    expect(msg).toMatchObject({ sent: false, configured: false });
    expect(msg.manualLink).toContain('wa.me/');

    // 27. a driver can't reach any of it
    const dctx = await browser.newContext();
    const d = await dctx.newPage();
    await useLocale(d, 'en');
    await login(d, ACCOUNTS.driver);
    for (const p of [`/api/orders/${order.id}/costing`, `/api/invoices/${invoice}`, '/api/reports/event-profitability', '/api/accounts']) expect((await apiFromPage(d, 'GET', p)).status, p).toBe(403);
    await dctx.close();
  });
});
