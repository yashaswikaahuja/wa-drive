import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';
import { openPanel } from './printDocPanels';

/**
 * Print Doc Pages panel (docs/decisions/one-operator-tool.md): a thumbnail per page; Earlier / Later,
 * Rotate, Duplicate and Delete with Undo; + Page; the sheet follows. The renumbering of text and
 * drawings is unit-tested in packages/media-tools/src/pageOps.test.ts. API mocked; made-up data.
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
// Wide (2:1) solid photos: on a portrait page they fill the width and a band in the middle.
const RED = png(80, 40, [220, 20, 20]);
const BLUE = png(80, 40, [20, 20, 220]);

async function open(page: Page) {
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/drive/download/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: url.includes('drv-blue') ? BLUE : RED });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.goto('/app/photos/printdoc?fileId=drv-red&fileIds=drv-blue&paper=a4&from=/app/files&name=Test', { waitUntil: 'domcontentloaded' });
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
  await expect(page.frameLocator('iframe[title="PDF document"]').locator('#numPages')).toContainText('2', { timeout: 30000 });
  await openPanel(page, 'pages');
}

/** The colour of a thumbnail at (fx, fy), fractions of its size: 'red', 'blue' or 'white'. */
async function thumbColour(page: Page, index: number, fx = 0.5, fy = 0.5) {
  return page.locator(`[data-doc-print-goto="${index + 1}"] img`).evaluate(async (img: HTMLImageElement, [x, y]) => {
    await img.decode().catch(() => {});
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const [r, , b] = g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data;
    if (r! > 150 && b! < 100) return 'red';
    if (b! > 150 && r! < 100) return 'blue';
    if (r! > 200 && b! > 200) return 'white';
    return `rgb ${r} ${b}`;
  }, [fx, fy] as const);
}
const thumbs = (page: Page) => page.locator('[data-doc-print-goto]');
const act = (page: Page, name: string) => page.locator(`[data-doc-print-page-act="${name}"]`);
const numPages = (page: Page) => page.frameLocator('iframe[title="PDF document"]').locator('#numPages');
const viewerPage = (page: Page) => {
  const f = page.frames().find((fr) => fr.url().includes('viewer.html'))!;
  return f.evaluate(() => (window as any).PDFViewerApplication?.page);
};

test.describe('Print Doc Pages panel', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  test.setTimeout(120_000);

  test('a thumbnail per page; tapping one opens it; Later swaps the pages', async ({ page }) => {
    await open(page);
    await expect(thumbs(page)).toHaveCount(2);
    expect(await thumbColour(page, 0)).toBe('red');
    expect(await thumbColour(page, 1)).toBe('blue');
    await thumbs(page).nth(1).click();
    await expect(thumbs(page).nth(1)).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => viewerPage(page)).toBe(2);
    await expect(act(page, 'down')).toBeDisabled();
    await thumbs(page).nth(0).click();
    await expect(act(page, 'up')).toBeDisabled();
    await act(page, 'down').click();
    await expect.poll(() => thumbColour(page, 0), { timeout: 20000 }).toBe('blue');
    expect(await thumbColour(page, 1)).toBe('red');
    await expect(thumbs(page).nth(1)).toHaveAttribute('aria-current', 'true');
    await expect(numPages(page)).toContainText('2', { timeout: 30000 });
    await expect.poll(() => viewerPage(page), { timeout: 20000 }).toBe(2);
  });

  test('Duplicate adds a copy after the page; the sheet gets the page too', async ({ page }) => {
    await open(page);
    await thumbs(page).nth(0).click();
    await act(page, 'duplicate').click();
    await expect(thumbs(page)).toHaveCount(3, { timeout: 20000 });
    expect(await thumbColour(page, 0)).toBe('red');
    expect(await thumbColour(page, 1)).toBe('red');
    expect(await thumbColour(page, 2)).toBe('blue');
    await expect(numPages(page)).toContainText('3', { timeout: 30000 });
    await expect(page.locator('[data-doc-print-subtitle="1"]')).toHaveAttribute('data-doc-print-pages', '3');
  });

  test('Delete removes the page and Undo brings it back; the last page cannot be deleted', async ({ page }) => {
    await open(page);
    await thumbs(page).nth(1).click();
    await act(page, 'delete').click();
    await expect(thumbs(page)).toHaveCount(1, { timeout: 20000 });
    expect(await thumbColour(page, 0)).toBe('red');
    await expect(act(page, 'delete')).toBeDisabled();
    await expect(numPages(page)).toContainText('1', { timeout: 30000 });
    await page.locator('[data-doc-print-page-undo="1"]').click();
    await expect(thumbs(page)).toHaveCount(2, { timeout: 20000 });
    expect(await thumbColour(page, 1)).toBe('blue');
    await expect(page.locator('[data-doc-print-page-undo="1"]')).toHaveCount(0);
    await expect(numPages(page)).toContainText('2', { timeout: 30000 });
  });

  test('Rotate turns the photo on the selected page only', async ({ page }) => {
    await open(page);
    await thumbs(page).nth(0).click();
    // Wide photo: the top of the page is white. Turned, it is tall and fills the top too.
    expect(await thumbColour(page, 0, 0.5, 0.2)).toBe('white');
    await act(page, 'rotate').click();
    await expect.poll(() => thumbColour(page, 0, 0.5, 0.2), { timeout: 20000 }).toBe('red');
    expect(await thumbColour(page, 1, 0.5, 0.2)).toBe('white');
  });

  test('a page with a whiteout is not rotated, so the whiteout keeps covering what it hides', async ({ page }) => {
    await open(page);
    await thumbs(page).nth(0).click();
    await expect.poll(() => viewerPage(page)).toBe(1);
    await openPanel(page, 'edit');
    await page.locator('[data-doc-print-tool="box"]').click();
    await expect(page.getByText('Whiteout added')).toBeVisible({ timeout: 15000 });
    await openPanel(page, 'pages');
    await thumbs(page).nth(0).click();
    const before = await thumbColour(page, 0, 0.5, 0.2);
    await act(page, 'rotate').click();
    await expect(page.getByText(/they would not turn with the photo/)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await thumbColour(page, 0, 0.5, 0.2)).toBe(before);
    // Left of the whiteout (it sits in the middle), the wide photo is still across the page.
    expect(await thumbColour(page, 0, 0.1, 0.5)).toBe('red');
    // The other page has no whiteout and still turns.
    await thumbs(page).nth(1).click();
    await act(page, 'rotate').click();
    await expect.poll(() => thumbColour(page, 1, 0.5, 0.2), { timeout: 20000 }).toBe('blue');
  });

  test('+ Page adds a blank page at the end', async ({ page }) => {
    await open(page);
    await page.locator('[data-doc-print-pages-panel="1"] [data-doc-print-blank="1"]').click();
    await expect(thumbs(page)).toHaveCount(3, { timeout: 20000 });
    expect(await thumbColour(page, 2)).toBe('white');
  });
});

test.describe('Print Doc Pages panel (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test.setTimeout(120_000);

  test('More has the Pages section; tapping a page opens it and closes More', async ({ page }) => {
    await open(page);
    await page.locator('[data-doc-print-more="1"]').tap();
    const sheet = page.locator('[data-doc-print-more-sheet="1"]');
    await expect(sheet.locator('[data-doc-print-goto]')).toHaveCount(2);
    for (const a of ['up', 'down', 'rotate', 'duplicate', 'delete']) await expect(sheet.locator(`[data-doc-print-page-act="${a}"]`)).toBeVisible();
    // + Page sits in the Files section on the phone, not twice.
    await expect(sheet.locator('[data-doc-print-blank="1"]')).toHaveCount(1);
    await sheet.locator('[data-doc-print-goto="2"]').tap();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => viewerPage(page)).toBe(2);
  });
});
