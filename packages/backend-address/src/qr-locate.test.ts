import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { locateAndReadQr } from './qr-locate.js';
import { looksLikeAadhaarQr, readQrTexts } from './qr-image.js';
import { qrPng } from './qr-fixture-image.js';

// Real Secure QRs carry a ~1 KB photo, so the symbol is a ~3000-digit number (version ~30).
// The locator only needs that density, so the payload is a fixed digit string: a signed fixture
// changes every run (fresh key and photo bytes), which made the hard case pass or fail by chance.
const payload = (() => {
  let seed = 20261122;
  let s = '2';
  while (s.length < 2964) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    s += String(seed % 10);
  }
  return s;
})();

/** QR in the lower right of a card photo, blurred, rotated, noisy (fixed seed), JPEG. */
async function cardPhoto(ppm: number, blur: number, rotate: number, quality: number, noise: number): Promise<Buffer> {
  const base = await qrPng(payload, 1);
  const modules = (await sharp(base).metadata()).width!;
  const side = Math.round(modules * ppm);
  const qr = await sharp(base).resize(side, side, { kernel: 'nearest' }).toBuffer();
  let img = sharp(await sharp({ create: { width: 1280, height: 860, channels: 3, background: '#f2efe8' } })
    .composite([{ input: qr, left: 1280 - side - 50, top: 860 - side - 120 }]).png().toBuffer());
  if (blur) img = img.blur(blur);
  if (rotate) img = img.rotate(rotate, { background: '#cfcac0' });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  let seed = 12345;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = Math.max(0, Math.min(255, data[i] + ((seed / 0x7fffffff) - 0.5) * noise));
  }
  return sharp(data, { raw: info }).jpeg({ quality }).toBuffer();
}

test('reads a clear card photo on the fast path', async () => {
  const r = await locateAndReadQr(await cardPhoto(3, 0, 0, 85, 0), looksLikeAadhaarQr);
  assert.equal(r.method, 'full');
  assert.deepEqual(r.texts, [payload]);
});

test('finds and reads a small, blurred, rotated QR that the plain reader misses', async () => {
  const photo = await cardPhoto(2.2, 1.1, 6, 60, 20);
  assert.deepEqual(await readQrTexts([photo]), [], 'plain reader should miss this one');
  const r = await locateAndReadQr(photo, looksLikeAadhaarQr);
  assert.deepEqual(r.texts, [payload]);
  assert.notEqual(r.method, 'full');
});

test('reads a located QR whose blurred JPEG modules washed out to grey', async () => {
  // Needs the gamma + strong sharpen view: the plain and thresholded views all fail on it.
  const r = await locateAndReadQr(await cardPhoto(2.2, 1.1, 6, 40, 20), looksLikeAadhaarQr);
  assert.deepEqual(r.texts, [payload]);
  assert.equal(r.method, 'located');
  assert.ok(r.attempts > 10, `read only after the plain views (attempts ${r.attempts})`);
});

test('quick mode skips the slow search; bad input returns nothing', async () => {
  const r = await locateAndReadQr(await sharp({ create: { width: 900, height: 600, channels: 3, background: '#fff' } }).png().toBuffer(), looksLikeAadhaarQr, { quick: true });
  assert.equal(r.method, 'none');
  assert.ok(r.attempts <= 2);
  assert.equal((await locateAndReadQr(Buffer.from('not an image'))).method, 'none');
});
