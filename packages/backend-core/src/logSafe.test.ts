import assert from 'node:assert/strict';
import test from 'node:test';
import { fileExt, maskPhone, redactDigits } from './logSafe.js';

test('maskPhone keeps only the last 4 digits', () => {
  assert.equal(maskPhone('917209372901'), '***2901');
  assert.equal(maskPhone('+91 72093 72901'), '***2901');
  assert.equal(maskPhone(917209372901), '***2901');
  assert.equal(maskPhone('123'), '***');
  assert.equal(maskPhone(''), '***');
  assert.equal(maskPhone(null), '***');
  assert.equal(maskPhone(undefined), '***');
});

test('redactDigits masks long digit runs and leaves short numbers', () => {
  assert.equal(redactDigits('send to 917209372901 failed'), 'send to ***2901 failed');
  assert.equal(redactDigits('aadhaar 123412341234 / pin 302001'), 'aadhaar ***1234 / pin 302001');
  assert.equal(redactDigits('HTTP 503 after 2 tries'), 'HTTP 503 after 2 tries');
  assert.equal(redactDigits(undefined), '');
});

test('fileExt returns only a lower-case extension', () => {
  assert.equal(fileExt('917209372901_1733100000000_file.JPG'), 'jpg');
  assert.equal(fileExt('Ramesh Kumar aadhaar.pdf'), 'pdf');
  assert.equal(fileExt('no-extension'), 'file');
  assert.equal(fileExt('weird.name.with spaces'), 'file');
  assert.equal(fileExt(undefined), 'file');
});
