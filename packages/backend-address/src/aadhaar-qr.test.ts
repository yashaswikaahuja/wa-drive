import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeAadhaarSecureQr, decimalToBytes, AadhaarQrError } from './aadhaar-qr.js';
import { fixtureSigner, fixtureStranger, securePayload, v2Text } from './qr-fixture.js';

const V2_TEXT = v2Text({
  district: 'Purnia', landmark: 'Near Temple', house: '12', location: 'Ward 4', pincode: '854301',
  post_office: 'Rampur', state: 'Bihar', street: 'Main Road', sub_district: 'Purnia East', vtc: 'Rampur',
});

test('decodes a V2 Secure QR and verifies the signature', () => {
  const result = decodeAadhaarSecureQr(securePayload(V2_TEXT), [fixtureSigner.publicKey]);
  assert.equal(result.version, 'V2');
  assert.equal(result.signature, 'valid');
  assert.deepEqual(result.address, {
    house: '12', street: 'Main Road', landmark: 'Near Temple', location: 'Ward 4', vtc: 'Rampur',
    post_office: 'Rampur', sub_district: 'Purnia East', district: 'Purnia', state: 'Bihar', pincode: '854301',
  });
});

test('returns address fields only, never identity fields', () => {
  const json = JSON.stringify(decodeAadhaarSecureQr(securePayload(V2_TEXT), []));
  for (const secret of ['Test Person', '01-01-1990', 'S/O', '1234201901', '6789']) {
    assert.ok(!json.includes(secret), `leaked ${secret}`);
  }
});

test('signature is unverified without UIDAI keys and invalid with the wrong key', () => {
  const payload = securePayload(V2_TEXT);
  assert.equal(decodeAadhaarSecureQr(payload, []).signature, 'unverified');
  assert.equal(decodeAadhaarSecureQr(payload, [fixtureStranger.publicKey]).signature, 'invalid');
});

test('a modified payload fails the signature check', () => {
  const payload = securePayload(V2_TEXT, { tamper: true });
  assert.equal(decodeAadhaarSecureQr(payload, [fixtureSigner.publicKey]).signature, 'invalid');
});

test('decodes the older unversioned layout', () => {
  const result = decodeAadhaarSecureQr(securePayload(V2_TEXT.slice(1, 17)), [fixtureSigner.publicKey]);
  assert.equal(result.version, 'V1');
  assert.equal(result.address.pincode, '854301');
  assert.equal(result.address.vtc, 'Rampur');
});

test('rejects text that is not a Secure QR number', () => {
  assert.throws(() => decimalToBytes('hello'), AadhaarQrError);
  assert.throws(() => decodeAadhaarSecureQr('9'.repeat(300), []), (e: any) => e.code === 'decompress_failed');
});

const LEGACY_XML = '<?xml version="1.0" encoding="UTF-8"?> <PrintLetterBarcodeData uid="999999999999" name="Test Person" gender="M" yob="1990" co="S/O Test Parent" house="12" street="Main Road" lm="Near Temple" loc="Ward 4" vtc="Rampur" po="Rampur" dist="Purnia" subdist="Purnia East" state="Bihar" pc="854301" dob="01/01/1990"/>';

test('reads the address from an old unsigned XML QR and drops identity fields', async () => {
  const { decodeLegacyXmlQr } = await import('./aadhaar-qr.js');
  const r = decodeLegacyXmlQr(LEGACY_XML);
  assert.equal(r.version, 'XML');
  assert.equal(r.signature, 'unsigned');
  assert.deepEqual(r.address, {
    house: '12', street: 'Main Road', landmark: 'Near Temple', location: 'Ward 4', vtc: 'Rampur',
    post_office: 'Rampur', sub_district: 'Purnia East', district: 'Purnia', state: 'Bihar', pincode: '854301',
  });
  const json = JSON.stringify(r);
  for (const secret of ['999999999999', 'Test Person', 'S/O', '1990']) assert.ok(!json.includes(secret), `leaked ${secret}`);
});

test('XML QR entities are decoded and attributes may be missing', async () => {
  const { decodeLegacyXmlQr } = await import('./aadhaar-qr.js');
  const r = decodeLegacyXmlQr('<PrintLetterBarcodeData loc="A &amp; B Colony" vtc="Rajgir" state="Bihar" pc="803116"/>');
  assert.equal(r.address.location, 'A & B Colony');
  assert.equal(r.address.house, '');
  assert.throws(() => decodeLegacyXmlQr('<PrintLetterBarcodeData name="x"/>'), AadhaarQrError);
});

test('the bundled UIDAI certificates load when no key is configured; env settings replace them', async () => {
  const { loadUidaiKeys, resetUidaiKeyCache } = await import('./aadhaar-qr.js');
  resetUidaiKeyCache();
  assert.equal(loadUidaiKeys({}).length, 3);
  resetUidaiKeyCache();
  const pem = fixtureSigner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.equal(loadUidaiKeys({ AADHAAR_QR_CERT_PEM: pem }).length, 1);
  resetUidaiKeyCache();
});
