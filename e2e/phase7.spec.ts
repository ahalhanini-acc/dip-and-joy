import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

/** Phase 7 key flows: employee with confidential pay + private document; task board. */
const run = Date.now().toString().slice(-7);
// 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.describe('Phase 7 — people & operations', () => {
  test.describe.configure({ timeout: 120_000 });

  test('create an employee, upload a private document, get a signed download link', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    await page.goto('/employees');
    await page.getByRole('button', { name: 'New employee' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Employee no.').fill(`E2E-${run}`);
    await d.getByLabel('Name', { exact: true }).fill(`E2E Employee ${run}`);
    await d.getByLabel('Pay type').selectOption('monthly_salary');
    await d.getByLabel('Base salary').fill('550.000');
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(d).toBeHidden();
    await page.getByRole('link', { name: `E2E Employee ${run}` }).click();
    await expect(page.getByTestId('employee-rate')).toContainText('550.000');

    await page.getByRole('button', { name: 'Upload document' }).click();
    const u = page.getByRole('dialog');
    await u.getByLabel('Document type').fill('national_id');
    await u.locator('#doc-file').setInputFiles({ name: 'id.png', mimeType: 'image/png', buffer: PNG });
    await u.locator('button[type=submit]').click();
    await expect(u).toBeHidden();
    await expect(page.getByRole('cell', { name: 'id.png' })).toBeVisible();

    // Signed link works for this user and is never a public object URL.
    const detail = (await apiFromPage(page, 'GET', `/api/employees/${page.url().split('/').pop()}`)).json;
    const link = await apiFromPage(page, 'POST', `/api/employee-documents/${detail.documents[0].id}/link`);
    expect(link.json.url).toMatch(/^\/api\/files\//);
    const status = await page.evaluate(async (url) => (await fetch(url)).status, link.json.url);
    expect(status).toBe(200);
  });

  test('task board: create a task and complete it', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'New task' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Title').fill(`E2E task ${run}`);
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(d).toBeHidden();
    const card = page.getByTestId('task-board').getByTestId('task-card').filter({ hasText: `E2E task ${run}` });
    await card.click();
    await page.getByRole('dialog').getByLabel('Status').selectOption('completed');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('col-completed')).toContainText(`E2E task ${run}`);
    const tasks = (await apiFromPage(page, 'GET', '/api/tasks')).json.items as { title: string; status: string }[];
    expect(tasks.find((x) => x.title === `E2E task ${run}`)?.status).toBe('completed');
  });
});
