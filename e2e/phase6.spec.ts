import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 6 key flow: invoice → partial payment → final payment → paid; trial balance stays balanced. */
const run = Date.now().toString().slice(-7);

test.describe('Phase 6 — invoicing & payments', () => {
  test.describe.configure({ timeout: 120_000 });

  test('issue an invoice, take a partial then a final payment', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    const customer = (await apiFromPage(page, 'POST', '/api/customers', { fullName: `E2E Finance ${run}`, phonePrimary: `078${run}` })).json.customer.id;
    const inv = await apiFromPage(page, 'POST', '/api/invoices', { customerId: customer, lines: [{ descriptionAr: 'خدمة ضيافة', descriptionEn: 'Catering service', quantity: '1', unitPrice: '150.000' }] });
    expect(inv.status).toBe(201);

    await page.goto(`/invoices/${inv.json.invoice.id}`);
    const actions = page.getByTestId('invoice-actions');
    await actions.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(page.locator('[data-status="issued"]')).toBeVisible();

    const pay = async (amount: string) => {
      await actions.getByTestId('record-payment').click();
      const d = page.getByRole('dialog');
      await d.getByLabel('Method').selectOption({ label: 'Cash' });
      await d.getByLabel('Amount').fill(amount);
      await d.getByRole('button', { name: 'Save' }).click();
      await expect(d).toBeHidden();
    };
    await pay('60.000');
    await expect(page.locator('[data-status="partially_paid"]')).toBeVisible();
    await expect(page.getByTestId('invoice-outstanding')).toContainText('90.000');
    await pay('90.000');
    await expect(page.locator('[data-status="paid"]')).toBeVisible();
    await expect(page.getByTestId('invoice-outstanding')).toContainText('0.000');

    await page.goto('/financial-reports');
    await expect(page.getByTestId('tb-status')).toHaveText('Balanced');
  });
});
