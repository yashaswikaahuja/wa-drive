import { test, expect, type Page } from '@playwright/test';

/**
 * File Manager per-person folders: a phone folder with people shows one folder per person and
 * "Unsorted"; files move between them; a person can be renamed. API mocked (no backend).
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

const RAMESH = '11111111-1111-4111-8111-111111111111';
const SUNITA = '22222222-2222-4222-8222-222222222222';
const FAMILY = '919000000001';
const SOLO = '919000000002';

const FILES = [
  { id: 'f1', fileName: 'aadhaar_ramesh.jpg', customerId: FAMILY, customerName: 'Ramesh family', mimeType: 'image/jpeg', source: 'whatsapp', timestamp: '2026-12-01T10:00:00Z', personId: RAMESH },
  { id: 'f2', fileName: 'pan_sunita.pdf', customerId: FAMILY, customerName: 'Ramesh family', mimeType: 'application/pdf', source: 'whatsapp', timestamp: '2026-12-01T10:01:00Z', personId: SUNITA },
  { id: 'f3', fileName: 'passport_photo.jpg', customerId: FAMILY, customerName: 'Ramesh family', mimeType: 'image/jpeg', source: 'whatsapp', timestamp: '2026-12-01T10:02:00Z', personId: null },
  { id: 'f4', fileName: 'marksheet.pdf', customerId: SOLO, customerName: 'Solo customer', mimeType: 'application/pdf', source: 'whatsapp', timestamp: '2026-12-02T10:00:00Z', personId: null },
];
const HOUSEHOLDS = [
  { phone: FAMILY, person_count: '2', persons: [
    { id: RAMESH, name: 'Ramesh Kumar', displayLabel: 'Ramesh Kumar', relationship: 'self' },
    { id: SUNITA, name: 'Sunita Devi', displayLabel: 'Sunita Devi', relationship: 'self' },
  ] },
];

async function mockApi(page: Page) {
  const calls: { method: string; path: string; body: any }[] = [];
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api/, '');
    const body = req.postData() ? JSON.parse(req.postData() as string) : null;
    calls.push({ method: req.method(), path, body });
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/drive/files/ws') return json(FILES);
    if (path === '/customers/households') return json(HOUSEHOLDS);
    if (path === '/customers/files/person' && req.method() === 'PATCH') return json({ ok: true, moved: body.fileIds.length });
    if (/\/customers\/persons\/[^/]+\/rename$/.test(path)) return json({ ok: true, name: body.name });
    if (path.startsWith('/drive/thumb/')) return route.fulfill({ status: 404, body: '' });
    return json([]);
  });
  return calls;
}

async function goBack(page: Page) {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
}

async function openCustomer(page: Page, name: RegExp) {
  await page.goto('/app/files', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name }).first().click();
}

test('a phone with people opens on its person folders; a phone without people shows files', async ({ page }) => {
  await mockApi(page);
  await openCustomer(page, /^Ramesh family/);
  await expect(page.getByRole('button', { name: /^Ramesh Kumar\s*1 item/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sunita Devi\s*1 item/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Unsorted\s*1 item/ })).toBeVisible();
  await expect(page.getByText(/passport_photo|passport photo/i)).toHaveCount(0);

  await page.getByRole('button', { name: /^Sunita Devi/ }).click();
  await expect(page.getByText(/pan_sunita|pan sunita/i).first()).toBeVisible();
  await expect(page.getByText(/aadhaar_ramesh|aadhaar ramesh/i)).toHaveCount(0);

  await goBack(page);
  await expect(page.getByRole('button', { name: /^Unsorted/ })).toBeVisible();
  await goBack(page);

  await page.getByRole('button', { name: /^Solo customer/ }).first().click();
  await expect(page.getByText(/marksheet/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Unsorted/ })).toHaveCount(0);
});

test('moving an unsorted photo to a person', async ({ page }) => {
  const calls = await mockApi(page);
  await openCustomer(page, /^Ramesh family/);
  await page.getByRole('button', { name: /^Unsorted/ }).click();
  await page.getByText(/passport_photo|passport photo/i).first().click({ button: 'right' });
  await page.getByRole('button', { name: 'Move to…' }).click();

  const dialog = page.getByRole('dialog', { name: /Move 1 file to/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Unsorted/ })).toBeDisabled();
  await dialog.getByRole('button', { name: /Ramesh Kumar/ }).click();
  await expect(dialog).toHaveCount(0);

  const move = calls.find((c) => c.path === '/customers/files/person');
  expect(move?.method).toBe('PATCH');
  expect(move?.body).toEqual({ fileIds: ['f3'], personId: RAMESH });

  // The emptied Unsorted folder offers the way back to this customer's people, not to the root.
  await expect(page.getByRole('button', { name: '← Back to Ramesh family' })).toBeVisible();
  await goBack(page);
  await expect(page.getByRole('button', { name: /^Ramesh Kumar\s*2 items/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Unsorted/ })).toHaveCount(0);
});

test('renaming a person', async ({ page }) => {
  const calls = await mockApi(page);
  await openCustomer(page, /^Ramesh family/);
  await page.getByRole('button', { name: /^Ramesh Kumar/ }).click();
  await page.getByRole('button', { name: 'Rename' }).click();

  const dialog = page.getByRole('dialog', { name: 'Rename person' });
  const input = dialog.getByLabel('Name');
  await input.fill('Ramesh Kumar Singh');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  const rename = calls.find((c) => c.path === `/customers/persons/${RAMESH}/rename`);
  expect(rename?.body).toEqual({ name: 'Ramesh Kumar Singh' });
  await expect(page.getByText('Ramesh Kumar Singh').first()).toBeVisible();
});
