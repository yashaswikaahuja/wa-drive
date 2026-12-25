import { expect, test } from '@playwright/test';

/**
 * The "Connect WhatsApp" QR must be drawn in the browser. The link code lets
 * anyone link a phone to the cafe's WhatsApp, so it must never go to a QR web service.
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

test('link QR is drawn locally and the code is not sent anywhere', async ({ page }) => {
  const code = '2@e2e-fake-link-code,not-a-real-session==';
  const leaked: string[] = [];
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://localhost') && !u.startsWith('http://127.0.0.1')) {
      if (u.includes(encodeURIComponent(code)) || u.includes('qrserver')) leaked.push(u);
    }
  });

  await page.addInitScript((auth) => {
    localStorage.setItem('cc-auth', JSON.stringify(auth));
    localStorage.setItem('cc-wa-connected', 'false');
  }, AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/auth/me')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'u1', workspace_id: 'ws_e2e0001', name: 'Test Operator', email: 'qa@example.com', role: 'admin', status: 'active' }),
      });
      return;
    }
    if (url.includes('/whatsapp/status')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ connected: false, status: 'qr', qr: code }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.goto('/app/whatsapp', { waitUntil: 'domcontentloaded' });
  const qr = page.locator('img[alt="QR"]');
  await expect(qr).toBeVisible({ timeout: 10000 });
  await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
  const size = await qr.evaluate((img: HTMLImageElement) => img.naturalWidth);
  expect(size).toBeGreaterThan(100);
  expect(leaked).toEqual([]);
});
