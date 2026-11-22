import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeAadhaarSecureQr } from './aadhaar-qr.js';
import { fixtureSigner, securePayload, v2Text } from './qr-fixture.js';
import { qrPng } from './qr-fixture-image.js';
import { looksLikeAadhaarQr, readQrTexts } from './qr-image.js';

const payload = securePayload(v2Text({ vtc: 'Rampur', post_office: 'Rampur', district: 'Purnia', state: 'Bihar', pincode: '854301' }));

test('finds a Secure QR in an image and it decodes with a valid signature', async () => {
  const png = await qrPng(payload);
  const texts = await readQrTexts([png]);
  assert.equal(texts.length, 1);
  assert.equal(texts[0], payload);
  assert.ok(looksLikeAadhaarQr(texts[0]));
  const decoded = decodeAadhaarSecureQr(texts[0], [fixtureSigner.publicKey]);
  assert.equal(decoded.signature, 'valid');
  assert.equal(decoded.address.pincode, '854301');
});

test('images without a QR, or not images at all, give nothing', async () => {
  assert.deepEqual(await readQrTexts([Buffer.from('not an image')]), []);
  assert.deepEqual(await readQrTexts([]), []);
});

test('ordinary QR codes are not mistaken for Aadhaar', async () => {
  const texts = await readQrTexts([await qrPng('upi://pay?pa=shop@upi')]);
  assert.equal(texts.length, 1);
  assert.equal(looksLikeAadhaarQr(texts[0]), false);
});
