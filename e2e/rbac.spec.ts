import { expect, test } from '@playwright/test';
import { ACCOUNTS } from './env';
import { apiFromPage, login, useLocale } from './helpers';

test.describe('permissions are enforced by the backend, not just hidden', () => {
  test('a driver sees no administration menu, gets a forbidden page, and the API returns 403', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.driver);
    await expect(page.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
    await page.goto('/admin/users');
    await expect(page.getByTestId('forbidden')).toBeVisible();
    expect((await apiFromPage(page, 'GET', '/api/users')).status).toBe(403);
    expect((await apiFromPage(page, 'GET', '/api/audit-logs')).status).toBe(403);
    expect((await apiFromPage(page, 'PATCH', '/api/settings', { values: { 'company.phone': '1' }, reason: 'hack attempt' })).status).toBe(403);
  });

  test('a General Manager cannot manage a peer manager, even by calling the API directly', async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.gm);
    const list = await apiFromPage(page, 'GET', `/api/users?search=${encodeURIComponent(ACCOUNTS.gm2)}`);
    const peerId = list.json.items[0].id as string;
    await page.goto(`/admin/users/${peerId}`);
    await expect(page.getByText('Owner and manager accounts can only be managed by the Owner')).toBeVisible();
    await expect(page.getByTestId('action-deactivate')).toHaveCount(0);
    const res = await apiFromPage(page, 'POST', `/api/users/${peerId}/deactivate`, { reason: 'peer takeover' });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('PRIVILEGED_ACCOUNT_OWNER_ONLY');
  });

  test('unauthenticated API calls are rejected', async ({ request }) => {
    for (const path of ['/api/users', '/api/roles', '/api/audit-logs', '/api/settings', '/api/auth/me']) {
      expect((await request.get(path)).status(), path).toBe(401);
    }
  });
});
