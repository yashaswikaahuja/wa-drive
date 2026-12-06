import { test, expect, type Page } from '@playwright/test';

/**
 * WhatsApp chat member chips: a chat whose phone has people shows All / each person / Unsorted;
 * a chip filters the chat's files, and selected files move to a person. API mocked.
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
const PHONE = '919000000001';
const file = (id: string, name: string, personId: string | null, minute: number) => ({
  id, driveFileId: id, fileName: `${PHONE}_17000000${minute}000_${name}`, customerId: PHONE, customerName: 'Ramesh family',
  source: 'whatsapp', mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
  timestamp: `2026-12-01T10:0${minute}:00Z`, personId,
});
const FILES = [
  file('f1', 'aadhaar.jpg', RAMESH, 1),
  file('f2', 'pan.pdf', SUNITA, 2),
  file('f3', 'photo.jpg', null, 3),
];

async function setup(page: Page, opts: { people?: boolean } = {}) {
  const calls: { method: string; path: string; body: any }[] = [];
  await page.addInitScript((auth) => {
    localStorage.setItem('cc-auth', JSON.stringify(auth));
    localStorage.setItem('cc-wa-connected', 'true');
  }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api/, '');
    const body = req.postData() ? JSON.parse(req.postData() as string) : null;
    calls.push({ method: req.method(), path, body });
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/whatsapp/status') return json({ connected: true, status: 'connected' });
    if (path === '/drive/files/ws') return json(FILES);
    if (path === '/customers/households') {
      return json(opts.people === false ? [] : [{ phone: PHONE, persons: [
        { id: RAMESH, name: 'Ramesh Kumar', displayLabel: 'Ramesh Kumar' },
        { id: SUNITA, name: 'Sunita Devi', displayLabel: 'Sunita Devi' },
      ] }]);
    }
    if (path === '/customers/files/person') return json({ ok: true, moved: body.fileIds.length });
    if (path.startsWith('/drive/thumb/')) return route.fulfill({ status: 404, body: '' });
    return json([]);
  });
  await page.goto('/app/whatsapp', { waitUntil: 'domcontentloaded' });
  await page.getByText('Ramesh family').first().click();
  return calls;
}

const chips = (page: Page) => page.getByRole('group', { name: 'Show files of' });
/** A file card's thumbnail (open; double-click selects). */
const cards = (page: Page) => page.locator('button[title^="Open \u00b7"]');

test('chips filter the chat to one person', async ({ page }) => {
  await setup(page);
  const row = chips(page);
  await expect(row.getByRole('button', { name: /^All\s*3/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByRole('button', { name: /^Ramesh Kumar\s*1/ })).toBeVisible();
  await expect(row.getByRole('button', { name: /^Unsorted\s*1/ })).toBeVisible();
  await expect(cards(page)).toHaveCount(3);

  await row.getByRole('button', { name: /^Sunita Devi/ }).click();
  await expect(row.getByRole('button', { name: /^Sunita Devi/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(cards(page)).toHaveCount(1);

  await row.getByRole('button', { name: /^All/ }).click();
  await expect(cards(page)).toHaveCount(3);
});

test('a selected unsorted file moves to a person', async ({ page }) => {
  const calls = await setup(page);
  await chips(page).getByRole('button', { name: /^Unsorted/ }).click();
  await expect(cards(page)).toHaveCount(1);
  await cards(page).first().dblclick();
  await page.getByRole('button', { name: 'Move to a person' }).click();

  const dialog = page.getByRole('dialog', { name: /Move 1 file to/ });
  await dialog.getByRole('button', { name: /Ramesh Kumar/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls.find((c) => c.path === '/customers/files/person')?.body).toEqual({ fileIds: ['f3'], personId: RAMESH });

  // Unsorted is empty now: its chip goes and the filter returns to All.
  await expect(chips(page).getByRole('button', { name: /^Unsorted/ })).toHaveCount(0);
  await expect(chips(page).getByRole('button', { name: /^Ramesh Kumar\s*2/ })).toBeVisible();
  await expect(chips(page).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
});

test('a chat whose phone has no people shows no chips', async ({ page }) => {
  await setup(page, { people: false });
  await expect(cards(page)).toHaveCount(3);
  await expect(chips(page)).toHaveCount(0);
  await cards(page).first().dblclick();
  await expect(page.getByText('1 selected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move to a person' })).toHaveCount(0);
});
