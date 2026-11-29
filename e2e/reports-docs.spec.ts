import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login } from './helpers';

/**
 * DJ-AUDIT-0017 (dashboard from the ledger) and DJ-AUDIT-0018 (statements and receipts), in Arabic (default).
 * Creates one DEV customer, one invoice and one payment; nothing is ever written to production.
 */
const run = Date.now().toString().slice(-7);

test.describe('dashboard, statements and receipts (Arabic)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('dashboard finance figures equal the profit & loss report; statement and receipt print with the logos', async ({ page }) => {
    await login(page, ACCOUNTS.owner);
    const customer = (await apiFromPage(page, 'POST', '/api/customers', { fullName: `E2E كشف ${run}`, phonePrimary: `077${run}` })).json.customer.id;
    const inv = (await apiFromPage(page, 'POST', '/api/invoices', { customerId: customer, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: '75.500' }] })).json.invoice;
    const issued = await apiFromPage(page, 'POST', `/api/invoices/${inv.id}/issue`, {});
    expect(issued.status).toBe(200);
    const invoiceNumber = issued.json.invoice.number as string; // the draft number is replaced when the invoice is issued
    const cash = ((await apiFromPage(page, 'GET', '/api/payment-methods')).json.methods as { code: string; id: string }[]).find((m) => m.code === 'cash')!.id;
    const pay = await apiFromPage(page, 'POST', '/api/payments', { idempotencyKey: `e2e-rcpt-${run}`, kind: 'payment', customerId: customer, paymentMethodId: cash, amount: '50.000', allocations: [{ invoiceId: inv.id, amount: '50.000' }] });
    expect(pay.status).toBe(201);

    // Dashboard (0017): the money figures are the ledger figures.
    await page.goto('/');
    await expect(page.getByTestId('dashboard-operations')).toBeVisible();
    const fin = page.getByTestId('dashboard-finance');
    await expect(fin).toBeVisible();
    const d = (await apiFromPage(page, 'GET', '/api/dashboard')).json;
    const pnl = (await apiFromPage(page, 'GET', `/api/reports/profit-and-loss?from=${d.range.from}&to=${d.range.to}`)).json;
    expect(d.finance.revenue).toBe(pnl.totalRevenue);
    expect(d.finance.netProfit).toBe(pnl.netProfit);
    await expect(fin.getByText('الإيرادات')).toBeVisible();

    // Customer statement (0018): Arabic, printable, closing balance = what the customer still owes.
    await page.goto(`/customers/${customer}/statement`);
    const doc = page.getByTestId('statement-document');
    await expect(doc.getByRole('heading', { name: 'كشف حساب عميل' })).toBeVisible();
    await expect(doc.getByTestId('statement-closing')).toContainText('25.500');
    await expect(doc.getByTestId('logo-primary')).toBeVisible();
    await expect(doc.getByTestId('document-footer').getByTestId('logo-wordmark')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');

    // Payment receipt (0018).
    await page.goto(`/payments/${pay.json.paymentId}/receipt`);
    const rc = page.getByTestId('receipt-document');
    await expect(rc.getByRole('heading', { name: 'سند قبض' })).toBeVisible();
    await expect(rc.getByTestId('receipt-amount')).toContainText('50.000');
    await expect(rc.getByText(invoiceNumber)).toBeVisible();
  });
});
