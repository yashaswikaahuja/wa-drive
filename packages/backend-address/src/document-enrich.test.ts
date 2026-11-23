import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanAadhaarQr } from './document-enrich.js';
import { fixtureSigner, fixtureStranger, securePayload, v2Text } from './qr-fixture.js';
import { qrPng } from './qr-fixture-image.js';

const ADDRESS = { vtc: 'Rampur', district: 'Purnia', state: 'Bihar', pincode: '854301' };

test('pre-scan: a usable QR is reported as used, before any AI call', async () => {
  const scan = await scanAadhaarQr([await qrPng(securePayload(v2Text(ADDRESS)))], [fixtureSigner.publicKey]);
  assert.equal(scan.qr.status, 'used');
  assert.equal(scan.qr.signature, 'valid');
  assert.equal(scan.texts.length, 1);
});

test('pre-scan: a badly signed QR on one page does not stop the search for a good one', async () => {
  const keys = [fixtureSigner.publicKey];
  const forged = await qrPng(securePayload(v2Text({ ...ADDRESS, vtc: 'Elsewhere' }), { tamper: true }));
  const good = await qrPng(securePayload(v2Text(ADDRESS)));
  const alone = await scanAadhaarQr([forged], keys);
  assert.notEqual(alone.qr.status, 'used', 'a tampered QR is never used');

  const scan = await scanAadhaarQr([await qrPng('https://example.org/not-aadhaar'), forged, good], keys);
  assert.equal(scan.qr.status, 'used');
  assert.equal(scan.texts.length, 2, 'usable QR first, the rejected one kept after it');
});

test('pre-scan: an untrusted signer is rejected', async () => {
  const scan = await scanAadhaarQr([await qrPng(securePayload(v2Text(ADDRESS)))], [fixtureStranger.publicKey]);
  assert.equal(scan.qr.status, 'rejected');
});

test('pre-scan: no QR and unreadable input report absent', async () => {
  const scan = await scanAadhaarQr([Buffer.from('not an image')]);
  assert.equal(scan.qr.status, 'absent');
  assert.deepEqual(scan.texts, []);
});
