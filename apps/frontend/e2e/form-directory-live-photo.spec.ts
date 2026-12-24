import { test, expect, type Page } from '@playwright/test';

/**
 * Form Directory (#437): a form whose photo is captured live (SSC: forms.photo_capture is
 * 'live') shows "Taken live in the form" and no Prepare Photo action. A form with only a
 * signature spec and no photo_capture shows neither. A form with a photo spec keeps
 * Prepare Photo.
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
    photo_capture: 'live',
  },
  {
    id: 'f-sig', name: 'Signature only form', short_name: 'SIG ONLY', portal: 'Other', url: 'https://example.gov.in',
    required_documents: ['Signature'], fee: { general: 0 }, fill_count: 0,
    photo_specs: null,
    signature_specs: { width: 300, height: 100, minKB: 10, maxKB: 30, format: 'jpg', bg: 'white' },
    photo_capture: null,
  },
  {
    id: 'f-ibps', name: 'IBPS Probationary Officer', short_name: 'IBPS PO', portal: 'IBPS', url: 'https://www.ibps.in',
    required_documents: ['Photo', 'Signature'], fee: { general: 850 }, fill_count: 0,
    photo_specs: { width: 200, height: 230, minKB: 20, maxKB: 50, format: 'jpg', bg: 'white' },
    signature_specs: { width: 140, height: 60, minKB: 10, maxKB: 20, format: 'jpg', bg: 'white' },
    photo_capture: null,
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

test('only live-photo forms say so; Prepare Photo needs a photo spec', async ({ page }) => {
  await setup(page);
  await page.goto('/app/forms', { waitUntil: 'domcontentloaded' });
  // Details show one form at a time: under the tapped row on phones, beside the list on desktop.
  const row = (name: string) => page.getByRole('list', { name: 'Forms' }).getByRole('button', { name: new RegExp(name) });
  await expect(row('SSC CHSL')).toBeVisible({ timeout: 30000 });
  await expect(row('SIG ONLY')).toBeVisible();
  const live = page.locator('[data-live-photo]');
  const prepare = page.getByRole('link', { name: /Prepare Photo/ });

  await row('SSC CHSL').click();
  await expect(live).toHaveCount(1);
  await expect(live).toContainText('Taken live in the form');
  await expect(prepare).toHaveCount(0);

  await row('SIG ONLY').click();
  await expect(page.getByText('300×100 px')).toBeVisible();
  await expect(live).toHaveCount(0);
  await expect(prepare).toHaveCount(0);

  await row('IBPS PO').click();
  await expect(prepare).toHaveCount(1);
  await expect(prepare).toHaveAttribute('href', /form=IBPS%20PO/);
  await expect(live).toHaveCount(0);
});