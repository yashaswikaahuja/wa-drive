import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, rgb } from 'pdf-lib';

/**
 * Documents (WhatsApp receive desk) should raster page-1 of a PDF
 * into the message tile — same PdfThumb path File Manager uses.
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

async function makePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 280]);
  page.drawRectangle({ x: 0, y: 0, width: 200, height: 280, color: rgb(0.85, 0.2, 0.15) });
  page.drawText('AADHAAR', { x: 28, y: 140, size: 28, color: rgb(1, 1, 1) });
  return Buffer.from(await doc.save());
}

async function setup(page: Page, pdf: Buffer) {
  await page.addInitScript((auth) => {
    localStorage.setItem('cc-auth', JSON.stringify(auth));
    localStorage.setItem('cc-wa-connected', 'true');
  }, AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/whatsapp/status')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ connected: true, status: 'connected' }),
      });
      return;
    }
    if (url.includes('/drive/files')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'pdf1',
            driveFileId: 'pdf1',
            fileName: '919006615450_1700000000000_aadhaar.pdf',
            customerId: '919006615450',
            customerName: 'Shubham Kumar',
            source: 'whatsapp',
            mimeType: 'application/pdf',
            timestamp: '2026-10-14T10:00:00Z',
          },
        ]),
      });
      return;
    }
    if (url.includes('/drive/download/')) {
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

test('Documents chat tile shows a raster PDF thumbnail', async ({ page }) => {
  const pdf = await makePdf();
  await setup(page, pdf);
  await page.goto('/app/whatsapp', { waitUntil: 'domcontentloaded' });
  await page.getByText('Shubham Kumar').first().click();
  const thumb = page.locator('[data-pdf-thumb="pdf1"]');
  await expect(thumb).toBeVisible({ timeout: 20000 });
  const box = await thumb.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeGreaterThan(40);
  expect(box!.height).toBeGreaterThan(40);
});
