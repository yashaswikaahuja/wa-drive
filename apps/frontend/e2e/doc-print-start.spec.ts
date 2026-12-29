import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';

/**
 * Print Doc's start screen (docs/decisions/one-operator-tool.md, step 1): shown with no document;
 * jobs and sources; picking the customer's files, this computer's files and a blank page open the
 * editor. API mocked (no backend); made-up data.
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

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, sum]);
}
/** A solid RGB PNG. */
function png(w: number, h: number, rgb: [number, number, number]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = 1 + w * 3;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * row + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PHOTO = png(120, 80, [200, 210, 220]);

const A = '919000000011';
const B = '919000000022';
const FILES = [
  { id: 'f-front', driveFileId: 'drv-front', fileName: 'front.jpg', customerId: A, customerName: 'Test A', mimeType: 'image/jpeg', source: 'whatsapp', tag: 'Aadhaar', timestamp: '2026-12-29T10:02:00Z' },
  { id: 'f-back', driveFileId: 'drv-back', fileName: 'back.jpg', customerId: A, customerName: 'Test A', mimeType: 'image/jpeg', source: 'whatsapp', tag: 'Aadhaar', timestamp: '2026-12-29T10:01:00Z' },
  { id: 'f-mark', driveFileId: 'drv-mark', fileName: 'marksheet.pdf', customerId: A, customerName: 'Test A', mimeType: 'application/pdf', source: 'whatsapp', tag: '10th Marksheet', timestamp: '2026-12-29T10:00:00Z' },
  { id: 'f-other', driveFileId: 'drv-other', fileName: 'other.jpg', customerId: B, customerName: 'Test B', mimeType: 'image/jpeg', source: 'whatsapp', tag: 'Photo', timestamp: '2026-12-29T09:00:00Z' },
];

async function mockApi(page: Page) {
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api/, '');
    if (path === '/drive/files/ws') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FILES) });
    if (path.startsWith('/drive/thumb/') || path.startsWith('/drive/download/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

async function dismissLater(page: Page) {
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
}

test.describe('Print Doc start screen', () => {
  test('opens with no document: jobs and sources, no editor', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos/printdoc', { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await expect(page.locator('[data-print-doc-start="1"]')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Print Doc' })).toBeVisible();
    for (const job of ['print', 'aadhaar', 'scan', 'photo', 'sheet', 'pdf']) {
      await expect(page.locator(`[data-print-doc-job="${job}"]`)).toBeVisible();
    }
    for (const src of ['files', 'upload', 'camera', 'blank']) {
      await expect(page.locator(`[data-print-doc-source="${src}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-doc-print="1"]')).toHaveCount(0);
  });

  test('Blank page opens the editor', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos/printdoc', { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await page.locator('[data-print-doc-source="blank"]').click();
    await expect(page).toHaveURL(/blank=1/);
    await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 15000 });
  });

  test('customer files: pick in order, one customer only, then the editor opens them', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos/printdoc?from=/app/files', { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await page.locator('[data-print-doc-source="files"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await expect(picker).toBeVisible();
    await picker.locator('[data-print-doc-pick="f-mark"]').click();
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await expect(picker.locator('[data-print-doc-pick="f-mark"]')).toHaveAttribute('aria-pressed', 'true');
    await picker.locator('[data-print-doc-pick="f-other"]').click();
    await expect(page.getByText('Pick files of one customer')).toBeVisible();
    await expect(picker.locator('[data-print-doc-pick="f-other"]')).toHaveAttribute('aria-pressed', 'false');
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page).toHaveURL(/fileId=drv-mark/);
    const url = new URL(page.url());
    expect(url.searchParams.get('fileIds')).toBe('drv-front');
    expect(url.searchParams.get('phone')).toBe(A);
    expect(url.searchParams.get('from')).toBe('/app/files');
    await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
  });

  test('with a customer, the picker shows only their files', async ({ page }) => {
    await mockApi(page);
    await page.goto(`/app/photos/printdoc?phone=${A}&name=Test%20A`, { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await expect(page.getByText(/For Test A/)).toBeVisible({ timeout: 15000 });
    await page.locator('[data-print-doc-source="files"]').click();
    await expect(page.locator('[data-print-doc-pick="f-front"]')).toBeVisible();
    await expect(page.locator('[data-print-doc-pick="f-other"]')).toHaveCount(0);
  });

  test('Aadhaar both sides: only ID cards, and the card layout opens', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos/printdoc', { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await page.locator('[data-print-doc-job="aadhaar"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await expect(picker.locator('[data-print-doc-pick="f-front"]')).toBeVisible();
    await expect(picker.locator('[data-print-doc-pick="f-mark"]')).toHaveCount(0);
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await picker.locator('[data-print-doc-pick="f-back"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page).toHaveURL(/docType=Aadhaar/);
    expect(new URL(page.url()).searchParams.get('fileIds')).toBe('drv-back');
    await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
  });

  test('files from this computer open in the editor; after a refresh it says to pick them again', async ({ page }) => {
    await mockApi(page);
    await page.goto('/app/photos/printdoc', { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await page.locator('[data-print-doc-upload-input="1"]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: PHOTO },
      { name: 'two.png', mimeType: 'image/png', buffer: PHOTO },
    ]);
    await expect(page).toHaveURL(/local=/);
    await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-doc-print-pdf="1"]')).toHaveAttribute('data-doc-print-sheet', '210x297', { timeout: 25000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/not kept after a refresh/)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-print-doc-start="1"]')).toBeVisible();
    await expect(page).not.toHaveURL(/local=/);
  });

  test('jobs Print Doc does not do yet open their own screen with the customer', async ({ page }) => {
    await mockApi(page);
    await page.goto(`/app/photos/printdoc?phone=${A}&name=Test%20A`, { waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await page.locator('[data-print-doc-job="photo"]').click();
    await expect(page).toHaveURL(new RegExp(`/app/photos/portal\\?phone=${A}&name=Test`));
  });
});
