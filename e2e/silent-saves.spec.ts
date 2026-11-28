import { expect, test, type Page, type Route } from '@playwright/test';
import { ACCOUNTS } from './env';
import { login } from './helpers';

/**
 * DJ-AUDIT-0021 / 0022 / 0023 — no save or load fails silently (Arabic UI, the default).
 * The failing server answers are simulated with page.route, so nothing is written to the database by these tests.
 */
const ERR_AR = 'حدث خطأ غير متوقع. حاول مجدداً.'; // errors.INTERNAL_ERROR
const fail = (status = 500, code = 'INTERNAL_ERROR') => (route: Route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code } }) });
const json = (body: unknown) => (route: Route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const ID = '00000000-0000-4000-8000-0000000000a1';

async function asOwner(page: Page) {
  await login(page, ACCOUNTS.owner);
}

test.describe('silent saves (Arabic)', () => {
  test('a failed logout keeps the user signed in and says so (FE-07)', async ({ page }) => {
    await asOwner(page);
    await page.route('**/api/auth/logout', fail(503, 'INTERNAL_ERROR'));
    await page.getByRole('button', { name: 'قائمة المستخدم' }).click();
    await page.getByRole('menuitem', { name: 'تسجيل الخروج' }).click();
    await expect(page.getByText('تعذّر تسجيل الخروج، وما زالت الجلسة مفتوحة. حاول مرة أخرى.')).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    await page.unroute('**/api/auth/logout');
  });

  test('a list that fails to load shows an error with retry, not "no data" (FE-05)', async ({ page }) => {
    await asOwner(page);
    await page.route(/\/api\/journal-entries\?/, fail());
    await page.goto('/accounting');
    await page.getByRole('tab', { name: 'القيود' }).click();
    const alert = page.getByRole('alert').filter({ hasText: ERR_AR });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: 'إعادة المحاولة' })).toBeVisible();
    await expect(page.getByText('لا توجد نتائج مطابقة.')).toHaveCount(0);
  });

  test('a failed save keeps what the user typed (FE-10)', async ({ page }) => {
    await asOwner(page);
    await page.route('**/api/vehicles', (r) => (r.request().method() === 'POST' ? fail()(r) : r.fallback()));
    await page.goto('/transport');
    const code = page.getByRole('textbox', { name: 'الرمز' }).first();
    await code.fill('VAN-KEEP-1');
    await page.getByRole('button', { name: 'مركبة جديدة' }).click();
    await expect(page.getByRole('alert').filter({ hasText: ERR_AR })).toBeVisible();
    await expect(code).toHaveValue('VAN-KEEP-1');
  });

  test('an action button shows the error, never a success it did not get, and sends one request on a double click (FE-04, FE-11)', async ({ page }) => {
    await asOwner(page);
    await page.goto('/accounting');
    await page.getByRole('tab', { name: 'القيود' }).click();
    let calls = 0;
    await page.route('**/api/accounting/backfill', async (r) => { calls++; await new Promise((res) => setTimeout(res, 800)); await fail()(r); });
    const btn = page.getByRole('button', { name: 'ترحيل العمليات السابقة' });
    await btn.dblclick();
    await expect(page.getByText(ERR_AR).first()).toBeVisible();
    expect(calls).toBe(1);
    await expect(page.getByText(/تم الترحيل/)).toHaveCount(0);
  });

  test('stock count submit saves the typed quantities first (FE-09)', async ({ page }) => {
    await asOwner(page);
    const sent: string[] = [];
    await page.route('**/api/stock-counts', (r) => (r.request().method() === 'GET' ? json({ items: [{ id: ID, number: 'SC-T-1', status: 'counting', startedAt: '2026-11-28T08:00:00Z', submittedBy: null }] })(r) : r.fallback()));
    await page.route(`**/api/stock-counts/${ID}`, json({ count: { status: 'counting', number: 'SC-T-1', submittedBy: null }, lines: [{ id: 'line-1', sku: 'T-1', nameAr: 'سكر', nameEn: 'Sugar', batchNumber: null, systemQuantity: '5.0000', countedQuantity: null, reason: null }] }));
    await page.route(`**/api/stock-counts/${ID}/lines`, (r) => { sent.push(`PUT ${r.request().postData()}`); return json({ ok: true })(r); });
    await page.route(`**/api/stock-counts/${ID}/submit`, (r) => { sent.push('SUBMIT'); return json({ ok: true })(r); });
    await page.goto('/inventory');
    await page.getByRole('tab', { name: 'الجرد' }).click();
    await page.getByRole('button', { name: 'فتح' }).first().click();
    await page.getByRole('textbox', { name: 'المعدود' }).fill('4.5');
    await page.getByRole('button', { name: 'تقديم', exact: true }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[0]).toContain('"countedQuantity":"4.5"');
    expect(sent[1]).toBe('SUBMIT');
  });

  test('cancelling a payroll run needs confirmation and the user\'s own reason (FE-12)', async ({ page }) => {
    await asOwner(page);
    let body = '';
    const run = { id: ID, number: 'PR-T-1', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'calculated', createdBy: null };
    await page.route('**/api/payroll-runs', (r) => (r.request().method() === 'GET' ? json({ items: [run] })(r) : r.fallback()));
    await page.route(`**/api/payroll-runs/${ID}`, json({ run, paid: false, lines: [] }));
    await page.route(`**/api/payroll-runs/${ID}/cancel`, (r) => { body = r.request().postData() ?? ''; return json({ ok: true })(r); });
    await page.goto('/payroll');
    await page.getByRole('button', { name: 'فتح' }).first().click();
    await page.getByTestId('payroll-cancel').click();
    const dialog = page.getByRole('dialog', { name: 'إلغاء مسير الرواتب' });
    const confirm = dialog.getByRole('button', { name: 'إلغاء مسير الرواتب' });
    await expect(confirm).toBeDisabled();
    expect(body).toBe('');
    await dialog.getByLabel('السبب').fill('أرقام الحضور غير مكتملة');
    await confirm.click();
    await expect.poll(() => body).toContain('أرقام الحضور غير مكتملة');
    expect(body).not.toContain('recalculate');
  });

  test('a server outage on the session check is shown as an error, not as "logged out" (FE-16)', async ({ page }) => {
    await asOwner(page);
    await page.route('**/api/auth/me', fail(503));
    await page.reload();
    await expect(page.getByTestId('session-check-failed')).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/login/);
    await page.unroute('**/api/auth/me');
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click();
    await expect(page.locator('#main')).toBeVisible();
  });

  test('a CSV export that the server refuses is shown as an error, not saved as a file (FE-17)', async ({ page }) => {
    await asOwner(page);
    await page.route('**/api/customers/export.csv', fail(403, 'FORBIDDEN'));
    await page.goto('/customers');
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.getByRole('link', { name: /تصدير/ }).click();
    await expect(page.getByText(/صلاحية|غير مسموح/).first()).toBeVisible();
    expect(downloaded).toBe(false);
  });
});
