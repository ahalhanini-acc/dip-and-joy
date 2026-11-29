import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login } from './helpers';

/** Step 4 — printable invoice and credit note (Arabic RTL, JOD with 3 decimals, official logos, tax placeholders). */
const run = Date.now().toString().slice(-7);

test('invoice and credit note print views (Arabic)', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, ACCOUNTS.owner);
  const customer = (await apiFromPage(page, 'POST', '/api/customers', { fullName: `E2E طباعة ${run}`, phonePrimary: `076${run}` })).json.customer.id;
  const inv = (await apiFromPage(page, 'POST', '/api/invoices', { customerId: customer, lines: [{ descriptionAr: 'عربة شوكولاتة', descriptionEn: 'Chocolate cart', quantity: '2', unitPrice: '62.125' }] })).json.invoice;

  // Draft: printable, clearly marked.
  await page.goto(`/invoices/${inv.id}/print`);
  const doc = page.getByTestId('invoice-document');
  await expect(doc.getByTestId('draft-mark')).toBeVisible();

  const issued = (await apiFromPage(page, 'POST', `/api/invoices/${inv.id}/issue`, {})).json.invoice;
  await page.goto(`/invoices/${inv.id}`);
  await expect(page.getByTestId('invoice-print')).toHaveAttribute('href', `/invoices/${inv.id}/print`);
  await page.goto(`/invoices/${inv.id}/print`);
  await expect(doc.getByRole('heading', { name: 'فاتورة', exact: true })).toBeVisible();
  await expect(doc.getByTestId('draft-mark')).toHaveCount(0);
  await expect(doc.getByText(issued.number)).toBeVisible();
  await expect(doc.getByTestId('invoice-total')).toContainText('124.250');
  await expect(doc.getByTestId('logo-primary')).toBeVisible();
  await expect(doc.getByTestId('document-footer').getByTestId('logo-wordmark')).toBeVisible();
  await expect(doc.getByTestId('tax-placeholders')).toContainText('جوفوترة');
  await expect(doc.getByTestId('tax-placeholders')).toContainText('بانتظار تحديده من المحاسب');
  expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');

  // Credit note: names the invoice it corrects.
  const cn = (await apiFromPage(page, 'POST', `/api/invoices/${inv.id}/credit-note`, { amount: '24.250', reason: 'E2E credit' })).json.creditNote;
  await page.goto(`/invoices/${cn.id}/print`);
  await expect(doc.getByRole('heading', { name: 'إشعار دائن' })).toBeVisible();
  await expect(doc.getByText(issued.number)).toBeVisible();
  await expect(doc.getByTestId('invoice-total')).toContainText('24.250');
});
