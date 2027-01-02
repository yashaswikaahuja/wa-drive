import { test, expect, type Page } from '@playwright/test';

/**
 * PDF Tools was removed; Print Doc is the document tool. Old links and bookmarks to
 * /app/photos/pdf and its sub-screens open Print Doc with the same query, and the Photos home
 * no longer offers PDF Tools. API mocked; made-up data.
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

async function mockApi(page: Page) {
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

test.describe('PDF Tools removed', () => {
  for (const old of ['pdf', 'pdf/organize', 'pdf/merge', 'pdf/split', 'pdf/compress', 'pdf/resize']) {
    test(`/app/photos/${old} opens Print Doc with the same query`, async ({ page }) => {
      await mockApi(page);
      await page.goto(`/app/photos/${old}?phone=919000000011&name=Test%20A`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/app\/photos\/printdoc\?phone=919000000011&name=Test(%20|\+)A$/);
      await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
    });
  }

  // Scan to PDF went the same way: the camera is in Print Doc's Files panel.
  for (const old of ['scan', 'pdf-scan']) {
    test(`/app/photos/${old} opens Print Doc with the same query`, async ({ page }) => {
      await mockApi(page);
      await page.goto(`/app/photos/${old}?phone=919000000011&name=Test%20A`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/app\/photos\/printdoc\?phone=919000000011&name=Test(%20|\+)A$/);
      await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
    });
  }

  test('the Photos home has no PDF Tools or Scan to PDF card', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Print Doc', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('PDF Tools', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Scan to PDF', { exact: true })).toHaveCount(0);
  });
});
