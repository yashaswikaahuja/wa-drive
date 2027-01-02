import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';

/**
 * Print Doc's Files panel (docs/decisions/one-operator-tool.md): with no document Print Doc opens a
 * blank page with the Files panel open. The customer's files, this computer and the camera open as a
 * new document when the blank page is untouched, and go after the last page otherwise.
 * API mocked (no backend); made-up data.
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
  { id: 'f-heic', driveFileId: 'drv-heic', fileName: 'IMG_0001.HEIC', customerId: A, customerName: 'Test A', mimeType: 'image/heic', source: 'whatsapp', tag: 'Photo', timestamp: '2026-12-29T09:30:00Z' },
  { id: 'f-other', driveFileId: 'drv-other', fileName: 'other.jpg', customerId: B, customerName: 'Test B', mimeType: 'image/jpeg', source: 'whatsapp', tag: 'Photo', timestamp: '2026-12-29T09:00:00Z' },
];

const filesQueries: string[] = [];
async function mockApi(page: Page) {
  filesQueries.length = 0;
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api/, '');
    if (path === '/drive/files/ws') {
      const customerId = url.searchParams.get('customerId') || '';
      filesQueries.push(customerId);
      const rows = customerId ? FILES.filter((f) => f.customerId === customerId) : FILES;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
    }
    if (path.startsWith('/drive/thumb/') || path.startsWith('/drive/download/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

async function dismissLater(page: Page) {
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
}

/** Open Print Doc and wait for the sheet. */
async function open(page: Page, query = '') {
  await page.goto(`/app/photos/printdoc${query}`, { waitUntil: 'domcontentloaded' });
  await dismissLater(page);
  await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('[data-doc-print-pdf="1"]')).toHaveAttribute('data-doc-print-sheet', '210x297', { timeout: 25000 });
}

const pagesShown = (page: Page) => page.locator('[data-doc-print-subtitle="1"]').getAttribute('data-doc-print-pages');

test.describe('Print Doc Files panel (desktop)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('opens with no document: a blank page and the Files panel, no start screen', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await expect(page.locator('[data-print-doc-start="1"]')).toHaveCount(0);
    await expect(page.locator('[data-doc-print-panel="files"]')).toBeVisible();
    for (const src of ['files', 'upload', 'camera']) {
      await expect(page.locator(`[data-print-doc-source="${src}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-print-doc-job="aadhaar"]')).toBeVisible();
    await expect(page.locator('[data-doc-print-blank="1"]')).toBeVisible();
    await expect(page.locator('[data-doc-print-tool="image"]')).toBeVisible();
    await expect(page.locator('[data-doc-print-tool="files"]')).toBeVisible();
    expect(await pagesShown(page)).toBe('1');
  });

  test('a document that opens with a file keeps the remembered panel, not Files', async ({ page }) => {
    await mockApi(page);
    await open(page, '?fileId=drv-mark');
    await expect(page.locator('[data-doc-print-panel="photo"]')).toBeVisible();
  });

  test('Blank page adds a page', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await page.locator('[data-doc-print-blank="1"]').click();
    await expect.poll(() => pagesShown(page)).toBe('2');
  });

  test('customer files on an empty document: pick in order, one customer only, then they open', async ({ page }) => {
    await mockApi(page);
    await open(page, '?from=/app/files');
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
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
  });

  test('with a customer, the picker shows only their files', async ({ page }) => {
    await mockApi(page);
    await open(page, `?phone=${A}&name=Test%20A`);
    await expect(page.locator('[data-print-doc-source="files"]')).toContainText('Their files');
    await page.locator('[data-print-doc-source="files"]').click();
    await expect(page.locator('[data-print-doc-pick="f-front"]')).toBeVisible();
    await expect(page.locator('[data-print-doc-pick="f-other"]')).toHaveCount(0);
    expect(filesQueries).toEqual([A]);
  });

  test('one ID card among other papers does not turn every page into a card', async ({ page }) => {
    await mockApi(page);
    await open(page, `?phone=${A}`);
    await page.locator('[data-print-doc-source="files"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await picker.locator('[data-print-doc-pick="f-mark"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page).toHaveURL(/fileId=drv-front/);
    expect(new URL(page.url()).searchParams.get('docType')).toBeNull();
  });

  test('only ID cards picked: the cards layout applies', async ({ page }) => {
    await mockApi(page);
    await open(page, `?phone=${A}`);
    await page.locator('[data-print-doc-source="files"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await picker.locator('[data-print-doc-pick="f-back"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page).toHaveURL(/docType=Aadhaar/);
  });

  test('an iPhone HEIC photo shows but cannot be picked', async ({ page }) => {
    await mockApi(page);
    await open(page, `?phone=${A}`);
    await page.locator('[data-print-doc-source="files"]').click();
    const heic = page.locator('[data-print-doc-pick="f-heic"]');
    await expect(heic).toHaveAttribute('aria-disabled', 'true');
    await heic.click({ force: true }); // aria-disabled: Playwright would wait forever
    await expect(page.getByText(/HEIC\) cannot open here/)).toBeVisible();
    await expect(heic).toHaveAttribute('aria-pressed', 'false');
  });

  test('Tab stays inside the picker', async ({ page }) => {
    await mockApi(page);
    await open(page, `?phone=${A}`);
    await page.locator('[data-print-doc-source="files"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await expect(picker.locator('[data-print-doc-pick="f-front"]')).toBeVisible();
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Tab');
      expect(await picker.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });

  test('Aadhaar both sides: only ID cards, and the card layout opens', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await page.locator('[data-print-doc-job="aadhaar"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');
    await expect(picker.getByText('Tap the front first, then the back')).toBeVisible();
    await expect(picker.locator('[data-print-doc-pick="f-front"]')).toBeVisible();
    await expect(picker.locator('[data-print-doc-pick="f-mark"]')).toHaveCount(0);
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await picker.locator('[data-print-doc-pick="f-back"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page).toHaveURL(/docType=Aadhaar/);
    expect(new URL(page.url()).searchParams.get('fileIds')).toBe('drv-back');
    // Both cards on one sheet.
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('1');
  });

  test('files from this computer open in the editor; after a refresh it says to pick them again', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await page.locator('[data-print-doc-upload-input="1"]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: PHOTO },
      { name: 'two.png', mimeType: 'image/png', buffer: PHOTO },
    ]);
    await expect(page).toHaveURL(/local=/);
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/not kept after a refresh/)).toBeVisible({ timeout: 15000 });
    await expect(page).not.toHaveURL(/local=/);
    await expect(page.locator('[data-doc-print-panel="files"]')).toBeVisible({ timeout: 20000 });
  });

  test('customer files on an open document go after the last page and survive a refresh', async ({ page }) => {
    await mockApi(page);
    await open(page, `?fileId=drv-mark&phone=${A}`);
    expect(await pagesShown(page)).toBe('1');
    await page.locator('[data-doc-print-panel-tab="files"]').click();
    const picker = page.locator('[data-print-doc-picker="1"]');

    // The marksheet is already open: picking it again adds nothing.
    await page.locator('[data-print-doc-source="files"]').click();
    await picker.locator('[data-print-doc-pick="f-mark"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page.getByText('Those files are already in the document')).toBeVisible();
    expect(await pagesShown(page)).toBe('1');

    // Aadhaar both sides on this document: one card page after the marksheet.
    await page.locator('[data-print-doc-job="aadhaar"]').click();
    await picker.locator('[data-print-doc-pick="f-front"]').click();
    await picker.locator('[data-print-doc-pick="f-back"]').click();
    await picker.locator('[data-print-doc-pick-open="1"]').click();
    await expect(page.getByText('Added 1 page')).toBeVisible();
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
    const url = new URL(page.url());
    expect(url.searchParams.get('fileId')).toBe('drv-mark');
    expect(url.searchParams.get('fileIds')).toBe('drv-front,drv-back');
    expect(url.searchParams.get('cardIds')).toBe('drv-front,drv-back');
    // The sheet opens on the first new page.
    await expect
      .poll(async () => {
        const viewer = page.frames().find((fr) => fr.url().includes('viewer.html'));
        return viewer ? viewer.evaluate(() => (window as any).PDFViewerApplication?.page).catch(() => 0) : 0;
      }, { timeout: 20000 })
      .toBe(2);

    // A refresh lays them out the same: the marksheet, then the two cards on one page.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissLater(page);
    await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 30000 });
    await expect.poll(() => pagesShown(page), { timeout: 25000 }).toBe('2');
  });

  test('files from this computer on an open document are added after the last page', async ({ page }) => {
    await mockApi(page);
    await open(page, '?fileId=drv-mark');
    await page.locator('[data-doc-print-panel-tab="files"]').click();
    const before = page.url();
    await page.locator('[data-print-doc-upload-input="1"]').setInputFiles([{ name: 'one.png', mimeType: 'image/png', buffer: PHOTO }]);
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
    expect(page.url()).toBe(before);
  });

  test('text typed on the blank page is kept: files are added after it, not opened over it', async ({ page }) => {
    await mockApi(page);
    await open(page);
    // Put a photo on the blank page, so the document is no longer untouched.
    await page.locator('[data-doc-print-image-input="1"]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PHOTO });
    await page.locator('[data-crop-apply="1"]').click({ timeout: 15000 });
    await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 20000 });
    await page.locator('[data-print-doc-upload-input="1"]').setInputFiles([{ name: 'one.png', mimeType: 'image/png', buffer: PHOTO }]);
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
    await expect(page).not.toHaveURL(/local=/);
  });
});

test.describe('Print Doc Files panel (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('More has the Files section with every source', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await page.locator('[data-doc-print-more="1"]').tap();
    const sheet = page.locator('[data-doc-print-more-sheet="1"]');
    await expect(sheet).toBeVisible();
    for (const src of ['files', 'upload', 'camera']) {
      await expect(sheet.locator(`[data-print-doc-source="${src}"]`)).toBeVisible();
    }
    await expect(sheet.locator('[data-print-doc-job="aadhaar"]')).toBeVisible();
    await expect(sheet.locator('[data-doc-print-tool="files"]')).toBeVisible();
    // Image is on the bottom bar, not repeated in the sheet.
    await expect(sheet.locator('[data-doc-print-tool="image"]')).toHaveCount(0);
    await sheet.locator('[data-print-doc-source="files"]').tap();
    await expect(page.locator('[data-print-doc-picker="1"]')).toBeVisible();
  });
});
