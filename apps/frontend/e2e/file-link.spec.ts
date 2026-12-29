import { test, expect, type Page } from '@playwright/test';

/**
 * Shared file link: /app/files?file=<id> opens the file in its folder, and "Copy link" gives that
 * link. The AI's hub_* tools return the same link. API mocked (no backend); made-up data.
 */

const AUTH = {
  state: {
    accessToken: 'e2e-token',
    refreshToken: 'e2e-refresh',
    user: { id: 'u1', workspaceId: 'ws_e2e0001', name: 'Test Operator', email: 'qa@example.com', role: 'admin' },
    isAuthenticated: true,
  },
  version: 0,
};

const PHONE = '919000000003';
const FILES = [
  { id: 'link-file-0001', fileName: 'test_marksheet.pdf', customerId: PHONE, customerName: 'Test customer', mimeType: 'application/pdf', source: 'printdoc', timestamp: '2026-12-28T08:23:07Z', personId: null },
  { id: 'link-file-0002', fileName: 'test_photo.jpg', customerId: PHONE, customerName: 'Test customer', mimeType: 'image/jpeg', source: 'whatsapp', timestamp: '2026-12-28T08:39:32Z', personId: null },
];
// 1x1 PNG
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function mockApi(page: Page) {
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api/, '');
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/drive/files/ws') return json(FILES);
    if (path.startsWith('/drive/download/') || path.startsWith('/drive/thumb/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
    }
    return json([]);
  });
}

test('a file link opens that file in the viewer', async ({ page }) => {
  await mockApi(page);
  await page.goto('/app/files?file=link-file-0002', { waitUntil: 'domcontentloaded' });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 10000 });
  await expect(dialog.getByText(/test.photo/i).first()).toBeVisible();
});

test('a link to a file that is not there says so', async ({ page }) => {
  await mockApi(page);
  await page.goto('/app/files?file=link-file-gone', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(/not in your files/i)).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Copy link gives the shared link of the file', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockApi(page);
  await page.goto(`/app/files?phone=${PHONE}`, { waitUntil: 'domcontentloaded' });
  const card = page.getByText(/test.marksheet/i).first();
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.click({ button: 'right' });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(`${new URL(baseURL!).origin}/app/files?file=link-file-0001`);
});
