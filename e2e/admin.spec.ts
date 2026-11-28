import { expect, test } from '@playwright/test';
import { CURRENT_PHASE, PERMISSIONS } from '@dj/shared';
import { ACCOUNTS } from './env';
import { login, useLocale } from './helpers';

test.describe('administration (owner)', () => {
  test.beforeEach(async ({ page }) => {
    await useLocale(page, 'en');
    await login(page, ACCOUNTS.owner);
  });

  test('collapsible sidebar remembers its state', async ({ page }) => {
    const sidebar = page.getByTestId('sidebar');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.getByTestId('sidebar-toggle').click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.reload();
    await expect(page.getByTestId('sidebar')).toHaveAttribute('data-collapsed', 'true');
    await page.getByTestId('sidebar-toggle').click();
    await expect(page.getByTestId('sidebar')).toHaveAttribute('data-collapsed', 'false');
  });

  test('create a staff user, see the one-time password, deactivate with a reason, and find it in the audit log', async ({ page }) => {
    const email = `e2e.created.${Date.now()}@dev.dipandjoy.test`;
    await page.getByRole('link', { name: 'Users' }).click();
    await expect(page.getByTestId('users-table')).toBeVisible();
    await page.getByTestId('new-user').click();
    await page.locator('#cu-name').fill('E2E Created Staff');
    await page.locator('#cu-email').fill(email);
    await page.locator('#cu-role').selectOption({ label: 'Driver' });
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByTestId('temp-password')).toHaveText(/^[A-Za-z0-9]{14}$/);
    await page.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByRole('heading', { name: 'E2E Created Staff' })).toBeVisible();

    await page.getByTestId('action-deactivate').click();
    const confirm = page.getByRole('dialog');
    await expect(confirm.getByRole('button', { name: 'Deactivate account' })).toBeDisabled();
    await confirm.locator('#confirm-reason').fill('E2E test cleanup');
    await confirm.getByRole('button', { name: 'Deactivate account' }).click();
    await expect(page.getByText('Deactivated').first()).toBeVisible();

    await page.getByRole('link', { name: 'Audit log' }).click();
    await expect(page.getByTestId('audit-table')).toContainText('Account deactivated');
    await expect(page.getByTestId('audit-table')).toContainText('E2E test cleanup');
  });

  test('roles page lists all 10 roles; owner role is not editable; planned keys are labelled', async ({ page }) => {
    await page.getByRole('link', { name: 'Roles & permissions' }).click();
    await expect(page.getByTestId('roles-list').locator('a')).toHaveCount(10);
    await page.getByRole('link', { name: /Driver/ }).click();
    await expect(page.locator('[data-key="dashboard.view"]')).toBeChecked();
    // Keys of later phases are labelled "Phase N"; once every phase is built there are none left.
    const planned = PERMISSIONS.filter((k) => k.phase > CURRENT_PHASE).length;
    if (planned > 0) await expect(page.getByText(/^Phase \d+$/).first()).toBeVisible();
    else await expect(page.getByText(/^Phase \d+$/)).toHaveCount(0);
    await page.goBack();
    await page.getByRole('link', { name: /Owner \/ Super Admin/ }).click();
    await expect(page.getByText('The Owner implicitly holds every permission').first()).toBeVisible();
    await expect(page.locator('[data-key="settings.edit"]')).toBeDisabled();
  });

  test('settings show JOD / 3 decimals / Asia/Amman as fixed', async ({ page }) => {
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.locator('#setting-localization\\.currency')).toHaveValue('JOD');
    await expect(page.locator('#setting-localization\\.currency')).toBeDisabled();
    await expect(page.locator('#setting-localization\\.currency_decimals')).toHaveValue('3');
    await expect(page.locator('#setting-localization\\.timezone')).toHaveValue('Asia/Amman');
  });
});
