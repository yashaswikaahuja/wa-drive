import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { locateAndReadQr } from './qr-locate.js';
import { looksLikeAadhaarQr, readQrTexts } from './qr-image.js';
import { qrPng } from './qr-fixture-image.js';
import { securePayload, v2Text } from './qr-fixture.js';

// Real Secure QRs carry a ~1 KB photo, so the symbol is dense (version ~30).
const payload = securePayload(
  v2Text({ vtc: 'Sithaura', post_office: 'Sithaura', sub_district: 'Silao', district: 'Nalanda', state: 'Bihar', pincode: '803116' }),
  { photoBytes: 1100 },
);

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

test('quick mode skips the slow search; bad input returns nothing', async () => {
  const r = await locateAndReadQr(await sharp({ create: { width: 900, height: 600, channels: 3, background: '#fff' } }).png().toBuffer(), looksLikeAadhaarQr, { quick: true });
  assert.equal(r.method, 'none');
  assert.ok(r.attempts <= 2);
  assert.equal((await locateAndReadQr(Buffer.from('not an image'))).method, 'none');
});
