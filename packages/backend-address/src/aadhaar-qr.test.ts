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
