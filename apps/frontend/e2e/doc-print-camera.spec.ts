import { test, expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';

/**
 * Print Doc camera (docs/decisions/one-operator-tool.md): on a computer the Camera source opens the
 * webcam in the page (getUserMedia); a phone opens its own camera app. Chromium runs with a made-up
 * webcam (a test picture), so nothing real is filmed. API mocked; made-up data.
 */

// A made-up webcam, and no permission prompt.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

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

async function mockApi(page: Page) {
  await page.addInitScript((auth) => { localStorage.setItem('cc-auth', JSON.stringify(auth)); }, AUTH);
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api/, '');
    if (path.startsWith('/drive/download/') || path.startsWith('/drive/thumb/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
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

const pagesShown = (page: Page) => page.locator('[data-doc-print-subtitle="1"]').getAttribute('data-doc-print-pages');

test.describe('Print Doc camera (computer)', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    permissions: ['camera'],
  });

  test('Camera opens the webcam; two photos are added as pages; the camera is released', async ({ page }) => {
    test.setTimeout(90_000);
    // Remember every video track, to check the camera light goes off.
    await page.addInitScript(() => {
      const w = window as any;
      w.__camTracks = [];
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        const s = await orig(c);
        s.getTracks().forEach((t) => w.__camTracks.push(t));
        return s;
      };
    });
    await mockApi(page);
    await open(page);
    await page.locator('[data-print-doc-source="camera"]').click();
    const dialog = page.locator('[data-print-doc-camera="1"]');
    await expect(dialog).toBeVisible();
    const take = page.locator('[data-print-doc-camera-take="1"]');
    await expect(take).toBeEnabled({ timeout: 15000 });
    expect(await page.locator('[data-print-doc-camera-video="1"]').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    await expect(page.locator('[data-print-doc-camera-add="1"]')).toBeDisabled();
    await take.click();
    await expect(page.locator('[data-print-doc-camera-shots="1"]')).toBeVisible();
    await take.click();
    await expect(page.locator('[data-print-doc-camera-shots="2"]')).toBeVisible();
    await page.locator('[data-print-doc-camera-add="1"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/local=/);
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
    const live = await page.evaluate(() => (window as any).__camTracks.filter((t: MediaStreamTrack) => t.readyState === 'live').length);
    expect(live).toBe(0);
  });

  test('closing the camera with Escape adds nothing and releases it', async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      const w = window as any;
      w.__camTracks = [];
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        const s = await orig(c);
        s.getTracks().forEach((t) => w.__camTracks.push(t));
        return s;
      };
    });
    await mockApi(page);
    await open(page);
    await page.locator('[data-print-doc-source="camera"]').click();
    await expect(page.locator('[data-print-doc-camera-take="1"]')).toBeEnabled({ timeout: 15000 });
    await page.locator('[data-print-doc-camera-take="1"]').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-print-doc-camera="1"]')).toHaveCount(0);
    expect(await pagesShown(page)).toBe('1');
    await expect(page).not.toHaveURL(/local=/);
    const live = await page.evaluate(() => (window as any).__camTracks.filter((t: MediaStreamTrack) => t.readyState === 'live').length);
    expect(live).toBe(0);
  });

  test('a blocked camera says how to allow it, and nothing can be taken', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('denied', 'NotAllowedError');
      };
    });
    await mockApi(page);
    await open(page);
    await page.locator('[data-print-doc-source="camera"]').click();
    await expect(page.locator('[data-print-doc-camera-problem="1"]')).toContainText('Camera is blocked');
    await expect(page.locator('[data-print-doc-camera-take="1"]')).toBeDisabled();
    await page.locator('[data-print-doc-camera-close="1"]').click();
    await expect(page.locator('[data-print-doc-camera="1"]')).toHaveCount(0);
  });

  test('on a document with work, camera photos go after the last page', async ({ page }) => {
    test.setTimeout(90_000);
    await mockApi(page);
    await open(page, '?fileId=drv-mark');
    await page.locator('[data-doc-print-panel-tab="files"]').click();
    await page.locator('[data-print-doc-source="camera"]').click();
    await expect(page.locator('[data-print-doc-camera-take="1"]')).toBeEnabled({ timeout: 15000 });
    await page.locator('[data-print-doc-camera-take="1"]').click();
    await page.locator('[data-print-doc-camera-add="1"]').click();
    await expect.poll(() => pagesShown(page), { timeout: 20000 }).toBe('2');
  });
});

test.describe('Print Doc camera (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a phone opens its own camera app, not the webcam dialog', async ({ page }) => {
    await mockApi(page);
    await open(page);
    await page.locator('[data-doc-print-more="1"]').tap();
    const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
    await page.locator('[data-doc-print-more-sheet="1"] [data-print-doc-source="camera"]').tap();
    await chooser;
    await expect(page.locator('[data-print-doc-camera="1"]')).toHaveCount(0);
  });
});
