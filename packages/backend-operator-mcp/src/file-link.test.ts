import test from 'node:test';
import assert from 'node:assert/strict';
import { fileIdFrom, fileLink } from './kit.js';

const ID = '1AbCdEfGhIjKlMnOp_q-12';

test('fileLink is the File Manager link (Copy link)', () => {
  assert.equal(fileLink(ID, 'https://app.example.test'), `https://app.example.test/app/files?file=${ID}`);
});

test('fileIdFrom takes an id or a Hub file link, nothing else', () => {
  assert.equal(fileIdFrom(ID), ID);
  assert.equal(fileIdFrom(` ${ID} `), ID);
  assert.equal(fileIdFrom(fileLink(ID, 'https://app.example.test')), ID);
  assert.equal(fileIdFrom(`http://localhost:5173/app/files/?file=${ID}&x=1`), ID, 'a local Hub and extra params');
  assert.equal(fileIdFrom(`https://app.example.test/app/files?phone=919000000001`), null, 'no file');
  assert.equal(fileIdFrom(`https://app.example.test/app/jobs?file=${ID}`), null, 'another page');
  assert.equal(fileIdFrom(`https://app.example.test/app/files?file=../etc`), null, 'a bad id');
  assert.equal(fileIdFrom(`javascript:alert(1)`), null);
  assert.equal(fileIdFrom(`https://app.example.test/app/files?file=${ID}${'x'.repeat(700)}`), null, 'too long');
  assert.equal(fileIdFrom(null), null);
});
