import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * Print Doc (#393) through the shipped UI: the page count in the subtitle, the
 * print-job summary (pages, copies, per sheet, sheets) and the tool states.
 * The summary must equal the page count of the PDF that Print produces.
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

const DOC_URL = '/app/photos/doc-print?fileId=drv-doc&paper=a4&from=/app/files&name=Shubham&phone=cust-1';

/** A4 document: a heading and form lines on every page. */
async function makePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(`Application form, page ${i + 1}`, { x: 60, y: 760, size: 18, font });
    for (let k = 0; k < 8; k++) {
      const y = 690 - k * 44;
      p.drawLine({ start: { x: 60, y }, end: { x: 535, y }, thickness: 0.8, color: rgb(0.5, 0.5, 0.5) });
    }
  }
  return Buffer.from(await doc.save());
}

async function setup(page: Page, pdf: Buffer) {
  await page.addInitScript((auth) => localStorage.setItem('cc-auth', JSON.stringify(auth)), AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', async (route) => {
    if (route.request().url().includes('/drive/download/')) {
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
}

/** Open the customer PDF in Print Doc and wait until its pages sit on the sheet. */
async function openDoc(page: Page) {
  await page.goto(DOC_URL, { waitUntil: 'domcontentloaded' });
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
  await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 30000 });
}

/** Click Print and count the pages of the PDF it hands to the printer. */
async function printedSheets(page: Page): Promise<number> {
  const b64 = await page.evaluate(async () => {
    const btn = document.querySelector('[data-doc-print-submit="1"]') as HTMLButtonElement | null;
    if (!btn) return '';
    const blobs: Blob[] = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      if (obj instanceof Blob && (obj.type === 'application/pdf' || obj.size > 500)) blobs.push(obj);
      return orig(obj);
    }) as typeof URL.createObjectURL;
    btn.click();
    const start = Date.now();
    while (Date.now() - start < 25000 && !blobs.length) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = orig;
    if (!blobs.length) return '';
    const buf = new Uint8Array(await blobs[blobs.length - 1].arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  if (!b64) return -1;
  const task = getDocument({ data: Uint8Array.from(Buffer.from(b64, 'base64')) });
  const pdf = await task.promise;
  const n = pdf.numPages;
  await task.destroy();
  return n;
}

type Job = { pages: number; copies: number; perSheet: number; sheets: number };

async function expectSummary(page: Page, place: 'bar' | 'strip' | 'sheet', job: Job) {
  const s = page.locator(`[data-doc-print-summary="${place}"]`);
  await expect(s).toBeVisible();
  await expect(s).toHaveAttribute('data-pages', String(job.pages));
  await expect(s).toHaveAttribute('data-copies', String(job.copies));
  await expect(s).toHaveAttribute('data-per-sheet', String(job.perSheet));
  await expect(s).toHaveAttribute('data-sheets', String(job.sheets));
  await expect(s).toContainText(`${job.sheets} A4 ${job.sheets === 1 ? 'sheet' : 'sheets'}`);
}

async function setCopies(page: Page, n: number) {
  const input = page.locator('[data-doc-print-copies="1"]');
  await input.fill(String(n));
  await input.dispatchEvent('input');
}

const toolBg = (page: Page, tool: string) =>
  page.locator(`[data-doc-print-tool="${tool}"]`).first().evaluate((el) => getComputedStyle(el).backgroundColor);

/** WCAG contrast of a tool's label against its own background over the toolbar. */
const labelContrast = (page: Page, tool: string) =>
  page.locator(`[data-doc-print-tool="${tool}"]`).first().evaluate((btn) => {
    const parse = (c: string) => {
      const m = (c.match(/[\d.]+/g) || ['0', '0', '0', '0']).map(Number);
      return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 };
    };
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let el = btn.parentElement; el; el = el.parentElement) {
      const c = parse(getComputedStyle(el).backgroundColor);
      if (c.a === 1) {
        base = c;
        break;
      }
    }
    const top = parse(getComputedStyle(btn).backgroundColor);
    const mix = (k: 'r' | 'g' | 'b') => top[k] * top.a + base[k] * (1 - top.a);
    const fg = parse(getComputedStyle(btn.children[1] as Element).color);
    const lum = (r: number, g: number, b: number) => {
      const lin = (v: number) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const a = lum(fg.r, fg.g, fg.b);
    const b = lum(mix('r'), mix('g'), mix('b'));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });

test.describe('Print Doc job summary (desktop)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('subtitle and summary count the real job, and Print produces that many sheets', async ({ page }) => {
    test.setTimeout(120_000);
    await setup(page, await makePdf(3));
    await openDoc(page);

    const subtitle = page.locator('[data-doc-print-subtitle="1"]');
    await expect(subtitle).toHaveAttribute('data-doc-print-pages', '3');
    await expect(subtitle).toContainText('3 pages');
    await expectSummary(page, 'bar', { pages: 3, copies: 1, perSheet: 1, sheets: 3 });
    await expect.poll(() => printedSheets(page), { timeout: 40000 }).toBe(3);

    // 2 copies, 2 per sheet: each copy is [1|2] [3|empty], so 4 sheets.
    await setCopies(page, 2);
    await page.locator('[data-doc-print-nup="2"]').click();
    await expectSummary(page, 'bar', { pages: 3, copies: 2, perSheet: 2, sheets: 4 });
    await expect.poll(() => printedSheets(page), { timeout: 40000 }).toBe(4);

    // + Page makes 4 pages. 3 copies at 1 per sheet: 12 sheets (3 pages would give 9).
    const sheetPdf = page.locator('[data-doc-print-pdf="1"]');
    const builtBefore = (await sheetPdf.getAttribute('data-doc-print-ready')) || '';
    await page.locator('[data-doc-print-blank="1"]').click();
    await expect(subtitle).toHaveAttribute('data-doc-print-pages', '4');
    await expect(subtitle).toContainText('4 pages');
    await expect(sheetPdf).not.toHaveAttribute('data-doc-print-ready', builtBefore, { timeout: 20000 });
    await expect(page.frameLocator('iframe[title="PDF document"]').locator('.stampEditor').first()).toBeVisible({ timeout: 30000 });
    await page.locator('[data-doc-print-nup="1"]').click();
    await setCopies(page, 3);
    await expectSummary(page, 'bar', { pages: 4, copies: 3, perSheet: 1, sheets: 12 });
    await expect.poll(() => printedSheets(page), { timeout: 60000 }).toBe(12);
  });

  test('inactive tools tint under the mouse; the active tool is outlined, underlined and readable', async ({ page }) => {
    test.setTimeout(60_000);
    await setup(page, await makePdf(1));
    await openDoc(page);
    await page.mouse.move(640, 700);

    // Hover feedback on an inactive tool, none on a disabled one.
    expect(await toolBg(page, 'draw')).toBe('rgba(0, 0, 0, 0)');
    await page.locator('[data-doc-print-tool="draw"]').hover();
    await expect.poll(() => toolBg(page, 'draw')).not.toBe('rgba(0, 0, 0, 0)');
    await expect(page.locator('[data-doc-print-tool="undo"]')).toBeDisabled();
    await page.locator('[data-doc-print-tool="undo"]').hover({ force: true });
    await page.waitForTimeout(300);
    expect(await toolBg(page, 'undo')).toBe('rgba(0, 0, 0, 0)');

    // Select is the armed tool on open: pressed, with the bar under it.
    const select = page.locator('[data-doc-print-tool="select"]');
    const text = page.locator('[data-doc-print-tool="text"]');
    await expect(select).toHaveAttribute('aria-pressed', 'true');
    await expect(select.locator('[data-doc-print-tool-on="1"]')).toHaveCount(1);
    await expect(text.locator('[data-doc-print-tool-on="1"]')).toHaveCount(0);

    // Arm Text: the state and the bar move with it.
    await text.click();
    await page.mouse.move(640, 700);
    await expect(text).toHaveAttribute('aria-pressed', 'true');
    await expect(text.locator('[data-doc-print-tool-on="1"]')).toHaveCount(1);
    await expect(select).toHaveAttribute('aria-pressed', 'false');
    await expect(select.locator('[data-doc-print-tool-on="1"]')).toHaveCount(0);
    // 11 px label on the active tint meets WCAG AA (4.5:1).
    expect(await labelContrast(page, 'text')).toBeGreaterThanOrEqual(4.5);
  });
});

test.describe('Print Doc job summary (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the job shows under the header and beside Copies in More, with no sideways scroll', async ({ page }) => {
    test.setTimeout(90_000);
    await setup(page, await makePdf(3));
    await openDoc(page);

    await expect(page.locator('[data-doc-print-subtitle="1"]')).toContainText('3 pages');
    await expect(page.locator('[data-doc-print-summary="bar"]')).toHaveCount(0);
    await expectSummary(page, 'strip', { pages: 3, copies: 1, perSheet: 1, sheets: 3 });

    // Change the job inside More: its summary updates while the sheet is open.
    await page.locator('[data-doc-print-more="1"]').tap();
    const sheet = page.locator('[data-doc-print-more-sheet="1"]');
    await expect(sheet).toBeVisible();
    await expectSummary(page, 'sheet', { pages: 3, copies: 1, perSheet: 1, sheets: 3 });
    await setCopies(page, 3);
    await sheet.locator('[data-doc-print-nup="2"]').tap();
    await expectSummary(page, 'sheet', { pages: 3, copies: 3, perSheet: 2, sheets: 6 });

    // Closed again, the header strip still says what Print will do.
    await page.locator('[data-doc-print-more-close="1"]').tap();
    await expect(sheet).toHaveCount(0);
    await expectSummary(page, 'strip', { pages: 3, copies: 3, perSheet: 2, sheets: 6 });

    const { scrollW, clientW } = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    expect(scrollW, `phone overflow: ${scrollW} > ${clientW}`).toBeLessThanOrEqual(clientW + 1);
  });
});
