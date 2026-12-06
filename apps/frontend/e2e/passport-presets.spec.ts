import { test, expect, type Page } from '@playwright/test';

/**
 * Photo Editor presets (#437): current exam sizes, signature presets in Signature mode,
 * and no SSC photo preset (SSC captures the photo live).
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

async function setup(page: Page) {
  await page.addInitScript((auth) => localStorage.setItem('cc-auth', JSON.stringify(auth)), AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
}

test('photo mode lists current exam presets and no SSC photo preset', async ({ page }) => {
  await setup(page);
  await page.goto('/app/photos/portal', { waitUntil: 'domcontentloaded' });
  const ibps = page.locator('[data-preset-id="ibps"]');
  await expect(ibps).toBeVisible({ timeout: 30000 });
  await expect(ibps).toContainText('200×230, 20–50 KB');
  await expect(page.locator('[data-preset-id="nta"]')).toBeVisible();
  await expect(page.locator('[data-preset-id="upsssc"]')).toBeVisible();
  await expect(page.locator('[data-preset-id="ssc"]')).toHaveCount(0);
  await expect(page.getByText('SSC takes the photo live in its form.')).toBeVisible();
});

test('signature mode lists SSC, IBPS, NTA and UPSSSC signature presets', async ({ page }) => {
  await setup(page);
  await page.goto('/app/photos/portal', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Signature$/ }).click();
  const ssc = page.locator('[data-preset-id="sig_ssc_6x2"]');
  await expect(ssc).toBeVisible({ timeout: 30000 });
  await expect(ssc).toContainText('10–20 KB');
  await expect(page.locator('[data-preset-id="sig_ssc_4x2"]')).toBeVisible();
  await expect(page.locator('[data-preset-id="sig_upsssc"]')).toBeVisible();
  const ibps = page.locator('[data-preset-id="sig_ibps"]');
  await ibps.click();
  await expect(ibps).toHaveAttribute('title', /Rule checked \d{4}-\d{2}-\d{2}/);
  await expect(page.locator('[data-preset-id="ibps"]')).toHaveCount(0);
});
