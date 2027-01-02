import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';

/**
 * Print Doc, ID cards (docs/decisions/one-operator-tool.md, "Aadhaar both sides"): front first then
 * back, and pressing Print (or PDF or Save) looks for the other side of each card. The same card
 * number: added. Name only: the operator is asked. Not found: said. API mocked (no backend);
 * made-up data. The front is a red picture and the back a blue one, so the order can be read off the sheet.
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
const FRONT = png(300, 190, [210, 50, 50]);
const BACK = png(300, 190, [50, 50, 210]);

const A = '919000000011';

type Answer = { type: string | null; side: 'front' | 'back' | null; orderedFileIds: string[]; via?: 'number' | 'name' | null };
let answers: Record<string, Answer> = {};
let siblingCalls: string[] = [];

const frontAnswer = (via?: 'number' | 'name'): Answer => ({ type: 'aadhaar', side: 'front', orderedFileIds: ['drv-front', 'drv-back'], ...(via ? { via } : {}) });
const backAnswer = (via?: 'number' | 'name'): Answer => ({ type: 'aadhaar', side: 'back', orderedFileIds: ['drv-back', 'drv-front'], ...(via ? { via } : {}) });

async function mockApi(page: Page, table: Record<string, Answer>) {
  answers = table;
  siblingCalls = [];
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api/, '');
    if (path.startsWith('/drive/download/') || path.startsWith('/drive/thumb/')) {
      const id = decodeURIComponent(path.split('/').pop() || '');
      return route.fulfill({ status: 200, contentType: 'image/png', body: id === 'drv-back' ? BACK : FRONT });
    }
    const sib = /^\/customers\/card-siblings\/[^/]+\/([^/]+)$/.exec(path);
    if (sib) {
      const id = decodeURIComponent(sib[1]!);
      siblingCalls.push(id);
      const a = answers[id];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(a ?? { type: null, side: null, orderedFileIds: [id] }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
}

async function open(page: Page, query: string) {
  await page.goto(`/app/photos/printdoc${query}`, { waitUntil: 'domcontentloaded' });
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
  await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 30000 });
}

/** The card photos on the sheet, left to right, by their colour. */
async function cardColours(page: Page): Promise<string[]> {
  const f = page.frames().find((fr) => fr.url().includes('viewer.html'));
  if (!f) return [];
  return f
    .evaluate(() => {
      const ui = (window as any).PDFViewerApplication?.pdfViewer?._layerProperties?.annotationEditorUIManager;
      if (!ui?.getEditors) return [] as string[];
      const found: { x: number; color: string }[] = [];
      for (const ed of ui.getEditors(0)) {
        if (!String(ed.__cyberTag || '').startsWith('c')) continue;
        const el = (ed.div?.querySelector('img') || ed.div?.querySelector('canvas')) as CanvasImageSource | null;
        if (!el) continue;
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(el, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0;
        let b = 0;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i]! > 240 && d[i + 1]! > 240 && d[i + 2]! > 240) continue;
          r += d[i]!;
          b += d[i + 2]!;
          n++;
        }
        n = n || 1;
        found.push({ x: ed.x, color: r / n > b / n + 40 ? 'red' : b / n > r / n + 40 ? 'blue' : 'other' });
      }
      return found.sort((p, q) => p.x - q.x).map((p) => p.color);
    })
    .catch(() => [] as string[]);
}

/** Press PDF and read the file it saves. */
async function pressPdf(page: Page): Promise<PDFDocument> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.locator('[data-doc-print-download="1"]').click(),
  ]);
  return PDFDocument.load(readFileSync((await download.path())!));
}

/** How many pictures are on a page of a saved PDF: the viewer saves each as a stamp annotation. */
function imagesOnPage(doc: PDFDocument, index: number): number {
  const annots = doc.getPage(index).node.Annots();
  if (!annots) return 0;
  let n = 0;
  for (let k = 0; k < annots.size(); k++) {
    const d = annots.lookup(k, PDFDict);
    if (d.get(PDFName.of('Subtype')) === PDFName.of('Stamp')) n++;
  }
  return n;
}

const CARD = `fileId=drv-front&phone=${A}&name=Test%20A&docType=Aadhaar`;

test.describe('Print Doc ID cards (desktop)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  test.setTimeout(120_000);

  test('Print looks for the back: the same card number adds it, front first, and it survives a refresh', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('number'), 'drv-back': backAnswer('number') });
    await open(page, `?${CARD}`);
    expect(await cardColours(page)).toEqual(['red']);
    const doc = await pressPdf(page);
    expect(doc.getPageCount()).toBe(1);
    expect(imagesOnPage(doc, 0)).toBe(2);
    await expect.poll(() => cardColours(page), { timeout: 20000 }).toEqual(['red', 'blue']);
    expect(new URL(page.url()).searchParams.get('fileIds')).toBe('drv-back');
    await expect(page.getByText('Added the back side of the card').first()).toBeVisible();
    await expect(page.locator('[data-print-doc-pair="1"]')).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 30000 });
    await expect.poll(() => cardColours(page), { timeout: 20000 }).toEqual(['red', 'blue']);
  });

  test('opening the back first: Print adds the front, and the front is on the left', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('number'), 'drv-back': backAnswer('number') });
    await open(page, `?fileId=drv-back&phone=${A}&name=Test%20A&docType=Aadhaar`);
    expect(await cardColours(page)).toEqual(['blue']);
    await pressPdf(page);
    await expect.poll(() => cardColours(page), { timeout: 20000 }).toEqual(['red', 'blue']);
  });

  test('both sides picked, back first: they open front first, and Print adds nothing', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('number'), 'drv-back': backAnswer('number') });
    await open(page, `?fileId=drv-back&fileIds=drv-front&phone=${A}&name=Test%20A&docType=Aadhaar`);
    await expect.poll(() => cardColours(page), { timeout: 20000 }).toEqual(['red', 'blue']);
    const before = siblingCalls.length;
    const doc = await pressPdf(page);
    expect(imagesOnPage(doc, 0)).toBe(2);
    await expect(page.getByText(/Added the/)).toHaveCount(0);
    await expect(page.locator('[data-print-doc-pair="1"]')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('fileIds')).toBe('drv-front');
    // Both are in the document: asking the Hub again finds nothing to add.
    expect(siblingCalls.length).toBeGreaterThanOrEqual(before);
    await expect.poll(() => cardColours(page)).toEqual(['red', 'blue']);
  });

  test('matched by name only: the operator is asked with the photo, and Yes adds it', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('name'), 'drv-back': backAnswer('name') });
    await open(page, `?${CARD}`);
    const press = page.locator('[data-doc-print-download="1"]').click();
    const dialog = page.locator('[data-print-doc-pair="1"]');
    await expect(dialog).toBeVisible({ timeout: 20000 });
    await expect(dialog.getByRole('heading')).toContainText('back of the same card');
    await expect(dialog).toContainText('matched by name only');
    await expect(page.locator('[data-print-doc-pair-photo="1"]')).toBeVisible({ timeout: 10000 });
    // Nothing was added, and nothing was saved, before the answer.
    expect(await cardColours(page)).toEqual(['red']);
    await page.locator('[data-print-doc-pair-yes="1"]').click();
    await press;
    await expect.poll(() => cardColours(page), { timeout: 30000 }).toEqual(['red', 'blue']);
  });

  test('an old backend that does not say how it matched is asked about, never added silently', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer(), 'drv-back': backAnswer() });
    await open(page, `?${CARD}`);
    void page.locator('[data-doc-print-download="1"]').click();
    await expect(page.locator('[data-print-doc-pair="1"]')).toBeVisible({ timeout: 20000 });
    expect(await cardColours(page)).toEqual(['red']);
  });

  test('No prints the card on its own, and the same photo is not asked about again', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('name'), 'drv-back': backAnswer('name') });
    await open(page, `?${CARD}`);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      (async () => {
        await page.locator('[data-doc-print-download="1"]').click();
        await page.locator('[data-print-doc-pair-no="1"]').click();
      })(),
    ]);
    expect(await PDFDocument.load(readFileSync((await download.path())!)).then((d) => imagesOnPage(d, 0))).toBe(1);
    expect(await cardColours(page)).toEqual(['red']);
    const calls = siblingCalls.length;
    await pressPdf(page);
    await expect(page.locator('[data-print-doc-pair="1"]')).toHaveCount(0);
    expect(siblingCalls.length).toBe(calls);
    expect(await cardColours(page)).toEqual(['red']);
  });

  test('Escape in the question is No', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('name'), 'drv-back': backAnswer('name') });
    await open(page, `?${CARD}`);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      (async () => {
        await page.locator('[data-doc-print-download="1"]').click();
        await expect(page.locator('[data-print-doc-pair="1"]')).toBeVisible({ timeout: 20000 });
        await page.keyboard.press('Escape');
      })(),
    ]);
    expect(download).toBeTruthy();
    expect(await cardColours(page)).toEqual(['red']);
  });

  test('no other side found: it says so, and the card prints on its own', async ({ page }) => {
    await mockApi(page, { 'drv-front': { type: 'aadhaar', side: 'front', orderedFileIds: ['drv-front'], via: null } });
    await open(page, `?${CARD}`);
    const doc = await pressPdf(page);
    expect(imagesOnPage(doc, 0)).toBe(1);
    await expect(page.getByText('Back side not found').first()).toBeVisible();
    expect(await cardColours(page)).toEqual(['red']);
  });

  test('with no customer there is nothing to look up', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('number'), 'drv-back': backAnswer('number') });
    await open(page, '?fileId=drv-front&docType=Aadhaar');
    await pressPdf(page);
    expect(siblingCalls).toEqual([]);
    expect(await cardColours(page)).toEqual(['red']);
  });

  test('Save to customer also brings the back in first', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('number'), 'drv-back': backAnswer('number') });
    let uploaded = 0;
    await page.route('**/api/customers/upload', (route) => {
      uploaded++;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fileId: 'new-1', fileName: 'x.pdf' }) });
    });
    await open(page, `?${CARD}`);
    await page.locator('[data-doc-print-panel-tab="print"]').click();
    await page.locator('[data-doc-print-save-button="1"]').click();
    await expect(page.locator('[data-doc-print-saved="1"]')).toBeVisible({ timeout: 40000 });
    expect(uploaded).toBe(1);
    await expect.poll(() => cardColours(page), { timeout: 20000 }).toEqual(['red', 'blue']);
  });
});

test.describe('Print Doc ID cards (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test.setTimeout(120_000);

  test('the question fits a phone and can be answered by tapping', async ({ page }) => {
    await mockApi(page, { 'drv-front': frontAnswer('name'), 'drv-back': backAnswer('name') });
    await open(page, `?${CARD}`);
    void page.locator('[data-doc-print-download="1"]').tap();
    const dialog = page.locator('[data-print-doc-pair="1"]');
    await expect(dialog).toBeVisible({ timeout: 20000 });
    const yes = page.locator('[data-print-doc-pair-yes="1"]');
    const no = page.locator('[data-print-doc-pair-no="1"]');
    for (const b of [yes, no]) {
      const box = (await b.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await yes.tap();
    await expect.poll(() => cardColours(page), { timeout: 30000 }).toEqual(['red', 'blue']);
  });
});
