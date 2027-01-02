import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { openPanel } from './printDocPanels';

/**
 * Print Doc "Save to customer" (docs/decisions/one-operator-tool.md): the document is kept as a PDF
 * in the customer's files through POST /api/customers/upload. With a customer known it is one tap;
 * for a walk-in the operator types the mobile number. Copies and per sheet are for printing and are
 * not saved. API mocked (no backend); made-up data.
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
const PHOTO = png(120, 80, [200, 210, 220]);

const A = '919000000011';

type Upload = { fields: Record<string, string>; pdf: Buffer; name: string };
const uploads: Upload[] = [];
let uploadStatus = 200;

/** The text fields and the file of one multipart upload. */
function readUpload(body: Buffer, contentType: string): Upload {
  const boundary = '--' + /boundary=(.+)$/.exec(contentType)![1];
  const fields: Record<string, string> = {};
  let pdf = Buffer.alloc(0);
  let name = '';
  const text = body.toString('latin1');
  for (const part of text.split(boundary).slice(1)) {
    if (part.startsWith('--')) break;
    const head = part.slice(0, part.indexOf('\r\n\r\n'));
    const field = /name="([^"]+)"/.exec(head)?.[1] || '';
    const start = part.indexOf('\r\n\r\n') + 4;
    const value = part.slice(start, part.length - 2); // the part ends with CRLF
    if (/filename="/.test(head)) {
      name = /filename="([^"]*)"/.exec(head)![1]!;
      pdf = Buffer.from(value, 'latin1');
    } else {
      fields[field] = Buffer.from(value, 'latin1').toString('utf8');
    }
  }
  return { fields, pdf, name };
}

async function mockApi(page: Page) {
  uploads.length = 0;
  uploadStatus = 200;
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api/, '');
    if (path.startsWith('/drive/download/') || path.startsWith('/drive/thumb/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/customers/upload', async (route) => {
    const req = route.request();
    uploads.push(readUpload(req.postDataBuffer()!, req.headers()['content-type']!));
    if (uploadStatus !== 200) {
      return route.fulfill({ status: uploadStatus, contentType: 'application/json', body: JSON.stringify({ error: 'Google Drive is disconnected. Connect Drive again in Settings.' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fileId: 'new-file-1', fileName: uploads.at(-1)!.name }) });
  });
}

/** Open Print Doc and wait for the sheet. */
async function open(page: Page, query = '') {
  await page.goto(`/app/photos/printdoc${query}`, { waitUntil: 'domcontentloaded' });
  const later = page.getByRole('button', { name: /^Later$/i });
  if (await later.isVisible().catch(() => false)) await later.click();
  await expect(page.locator('[data-doc-print="1"]')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('[data-doc-print-pdf="1"]')).toHaveAttribute('data-doc-print-sheet', '210x297', { timeout: 25000 });
}

const save = (page: Page) => page.locator('[data-doc-print-save-button="1"]');

test.describe('Print Doc Save to customer (desktop)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('with a customer known it is one tap, and the PDF is saved for them', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    await open(page, `?fileId=drv-mark&phone=${A}&name=Test%20A`);
    await openPanel(page, 'print');
    await expect(page.locator('[data-doc-print-save-customer="1"]')).toContainText('Test A');
    await expect(page.locator('[data-doc-print-save-phone="1"]')).toHaveCount(0);
    await expect(save(page)).toBeEnabled();
    await save(page).click();
    await expect(page.locator('[data-doc-print-saved="1"]')).toContainText('Saved to Test A', { timeout: 20000 });
    await expect(page.locator('[data-doc-print-saved-link="1"]')).toHaveAttribute('href', '/app/files?file=new-file-1');

    expect(uploads).toHaveLength(1);
    const u = uploads[0]!;
    expect(u.fields.phone).toBe(A);
    expect(u.fields.personName).toBe('Test A');
    expect(u.fields.source).toBe('printdoc');
    expect(JSON.parse(u.fields.sourceMetadata!)).toEqual({ type: 'print-doc', pages: 1, paper: 'a4' });
    expect(u.name).toMatch(/^test-a-print-doc-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(u.pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await PDFDocument.load(u.pdf)).getPageCount()).toBe(1);
  });

  test('a walk-in needs a valid mobile number; +91 and spaces are accepted', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    await open(page);
    await openPanel(page, 'print');
    const phone = page.locator('[data-doc-print-save-phone="1"]');
    await expect(save(page)).toBeDisabled();
    await phone.fill('12345');
    await expect(page.locator('[data-doc-print-save-problem="1"]')).toContainText('10-digit');
    await expect(save(page)).toBeDisabled();
    await phone.fill('5000000011'); // not a mobile number (mobiles start with 6 to 9)
    await expect(save(page)).toBeDisabled();
    await phone.fill('+91 90000 00011');
    await expect(page.locator('[data-doc-print-save-problem="1"]')).toHaveCount(0);
    await expect(save(page)).toBeEnabled();
    await save(page).click();
    await expect(page.locator('[data-doc-print-saved="1"]')).toBeVisible({ timeout: 20000 });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.fields.phone).toBe(A);
    expect(uploads[0]!.fields.personName).toBe('');
    expect(uploads[0]!.name).toMatch(/^print-doc-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  test('a name typed for a walk-in goes on the file', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    await open(page);
    await openPanel(page, 'print');
    await page.locator('[data-doc-print-save-phone="1"]').fill('9000000011');
    await page.locator('[data-doc-print-save-name="1"]').fill('Test B');
    await save(page).click();
    await expect(page.locator('[data-doc-print-saved="1"]')).toContainText('Saved to Test B', { timeout: 20000 });
    expect(uploads[0]!.fields.personName).toBe('Test B');
    expect(uploads[0]!.name).toMatch(/^test-b-print-doc-/);
  });

  test('copies and per sheet are for printing: the saved PDF is the document, one copy', async ({ page }) => {
    test.setTimeout(120_000);
    await mockApi(page);
    await open(page, `?fileId=drv-mark&phone=${A}&name=Test%20A`);
    await openPanel(page, 'pages');
    await page.locator('[data-doc-print-pages-panel="1"] [data-doc-print-blank="1"]').click();
    await expect(page.locator('[data-doc-print-subtitle="1"]')).toHaveAttribute('data-doc-print-pages', '2', { timeout: 20000 });
    await openPanel(page, 'print');
    await page.locator('[data-doc-print-copies="1"]').fill('3');
    await page.locator('[data-doc-print-nup="2"]').click();
    await expect(page.locator('[data-doc-print-summary="bar"]')).toHaveAttribute('data-sheets', '3');
    await save(page).click();
    await expect(page.locator('[data-doc-print-saved="1"]')).toBeVisible({ timeout: 30000 });
    expect((await PDFDocument.load(uploads[0]!.pdf)).getPageCount()).toBe(2);
    expect(JSON.parse(uploads[0]!.fields.sourceMetadata!).pages).toBe(2);
  });

  test('when Drive is disconnected the operator is told, and nothing is marked saved', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    uploadStatus = 409;
    await open(page, `?fileId=drv-mark&phone=${A}&name=Test%20A`);
    await openPanel(page, 'print');
    await save(page).click();
    await expect(page.getByText('Google Drive is disconnected').first()).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-doc-print-saved="1"]')).toHaveCount(0);
    await expect(save(page)).toBeEnabled();
  });
});

test.describe('Print Doc Save to customer (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the Print section of More has Save, and it saves', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    await open(page, `?fileId=drv-mark&phone=${A}&name=Test%20A`);
    await page.locator('[data-doc-print-more="1"]').tap();
    const sheet = page.locator('[data-doc-print-more-sheet="1"]');
    await expect(sheet.locator('[data-doc-print-save-customer="1"]')).toContainText('Test A');
    await sheet.locator('[data-doc-print-save-button="1"]').tap();
    await expect(sheet.locator('[data-doc-print-saved="1"]')).toBeVisible({ timeout: 20000 });
    expect(uploads).toHaveLength(1);
  });
});
