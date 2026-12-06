import { test, expect, type Page } from '@playwright/test';

/**
 * Form Directory (#437): a form whose photo is captured live (SSC: no photo spec, a
 * signature spec) shows "Taken live in the form" and no Prepare Photo action. A form
 * with a photo spec keeps Prepare Photo.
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

const FORMS = [
  {
    id: 'f-ssc', name: 'SSC Combined Higher Secondary Level', short_name: 'SSC CHSL', portal: 'SSC', url: 'https://ssc.gov.in',
    required_documents: ['Aadhaar', 'Signature'], fee: { general: 100 }, fill_count: 0,
    photo_specs: null,
    signature_specs: { width: 600, height: 200, minKB: 10, maxKB: 20, format: 'jpg', bg: 'white' },
  },
  {
    id: 'f-ibps', name: 'IBPS Probationary Officer', short_name: 'IBPS PO', portal: 'IBPS', url: 'https://www.ibps.in',
    required_documents: ['Photo', 'Signature'], fee: { general: 850 }, fill_count: 0,
    photo_specs: { width: 200, height: 230, minKB: 20, maxKB: 50, format: 'jpg', bg: 'white' },
    signature_specs: { width: 140, height: 60, minKB: 10, maxKB: 20, format: 'jpg', bg: 'white' },
  },
];

async function setup(page: Page) {
  await page.addInitScript((auth) => localStorage.setItem('cc-auth', JSON.stringify(auth)), AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', (route) => {
    const url = route.request().url();
    if (/\/forms(\/search)?(\?|$)/.test(url)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FORMS) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

test('live-photo form has no Prepare Photo action; photo-spec form keeps it', async ({ page }) => {
  await setup(page);
  await page.goto('/app/forms', { waitUntil: 'domcontentloaded' });
  const ssc = page.getByText('SSC CHSL', { exact: false }).first();
  await expect(ssc).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-live-photo]')).toHaveCount(1);
  await expect(page.locator('[data-live-photo]')).toContainText('Taken live in the form');
  const prepare = page.getByRole('link', { name: /Prepare Photo/ });
  await expect(prepare).toHaveCount(1);
  await expect(prepare).toHaveAttribute('href', /form=IBPS%20PO/);
});
