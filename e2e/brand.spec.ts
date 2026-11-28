import { expect, test, type Locator } from '@playwright/test';
import { ACCOUNTS } from './env';
import { login } from './helpers';

/** Official logo pack (apps/web/public/brand) is wired in: favicons, PWA icons, logos load from the shipped files. */
async function loaded(img: Locator) {
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
}

test('favicons, apple-touch icon and PWA manifest icons point at the official pack', async ({ page, request }) => {
  await page.goto('/login');
  const hrefs = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((ls) => ls.map((l) => (l as HTMLLinkElement).getAttribute('href')));
  expect(hrefs.sort()).toEqual(['/brand/app-icons/apple-touch-icon.png', '/brand/app-icons/favicon.ico', '/brand/app-icons/favicon.svg']);

  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.icons).toEqual([
    { src: '/brand/app-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/brand/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/brand/app-icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const path of [...hrefs, ...manifest.icons.map((i: { src: string }) => i.src)]) {
    const res = await request.get(path!);
    expect(res.status(), path!).toBe(200);
    expect(res.headers()['content-type'], path!).toMatch(/image\//);
  }
});

test('login shows the primary logo; the app shell shows the horizontal logo', async ({ page }) => {
  await page.goto('/login');
  await loaded(page.getByTestId('logo-primary'));
  await login(page, ACCOUNTS.owner);
  await loaded(page.getByTestId('sidebar').getByTestId('logo-horizontal'));
});
