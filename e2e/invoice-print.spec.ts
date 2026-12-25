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

  // Clean A4 print layout: brand colour and font survive printing, screen chrome is hidden, rows never split.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('print')).toBeHidden();
  const look = await doc.evaluate((el) => {
    const h1 = el.querySelector('h1')!;
    const cs = getComputedStyle(h1);
    const row = el.querySelector('[data-testid="invoice-lines"] tbody tr')!;
    return { color: cs.color, font: cs.fontFamily, adjust: getComputedStyle(el).getPropertyValue('print-color-adjust'), rowBreak: getComputedStyle(row).breakInside, head: getComputedStyle(el.querySelector('thead')!).display };
  });
  expect(look.color).toBe('rgb(142, 44, 72)'); // Berry #8E2C48
  expect(look.font).toContain('El Messiri');
  expect(look.adjust).toBe('exact');
  expect(look.rowBreak).toBe('avoid');
  expect(look.head).toBe('table-header-group'); // the column headers repeat on every printed page
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  const boxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) expect(b).toEqual([595, 842]); // every page is A4 (210 × 297 mm = 595 × 842 pt), not US Letter (612 × 792)
  await page.emulateMedia({ media: 'screen' });

  // Credit note: names the invoice it corrects.
  const cn = (await apiFromPage(page, 'POST', `/api/invoices/${inv.id}/credit-note`, { amount: '24.250', reason: 'E2E credit' })).json.creditNote;
  await page.goto(`/invoices/${cn.id}/print`);
  await expect(doc.getByRole('heading', { name: 'إشعار دائن' })).toBeVisible();
  await expect(doc.getByText(issued.number)).toBeVisible();
  await expect(doc.getByTestId('invoice-total')).toContainText('24.250');
});
