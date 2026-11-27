import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { login, useLocale } from './helpers';

test.describe('authentication & localisation', () => {
  test('login page is Arabic + RTL by default and switches instantly to English + LTR', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
    await page.getByRole('button', { name: /English/ }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });

  test('wrong password shows a translated generic error', async ({ page }) => {
    await useLocale(page, 'ar');
    await page.goto('/login');
    await page.locator('#email').fill(ACCOUNTS.owner);
    await page.locator('#password').fill('definitely-wrong-123');
    await page.locator('form button[type=submit]').click();
    await expect(page.getByRole('alert')).toContainText('البريد الإلكتروني أو كلمة المرور غير صحيحة');
  });

  test('owner signs in, sees real dashboard widgets, and signs out', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
    await expect(page.getByRole('heading', { name: /Welcome, E2E Owner/ })).toBeVisible();
    await expect(page.getByTestId('dashboard-widgets')).toContainText('Active users');
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/login\?next=/);
  });

  test('session cookie is HttpOnly and not readable by scripts', async ({ page, context }) => {
    await login(page, ACCOUNTS.driver);
    const cookies = await context.cookies();
    const sid = cookies.find((c) => c.name.endsWith('dj_sid'));
    expect(sid?.httpOnly).toBe(true);
    expect(sid?.sameSite).toBe('Strict');
    expect(await page.evaluate(() => document.cookie)).not.toContain('dj_sid');
  });
});
