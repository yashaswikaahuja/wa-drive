import test from 'node:test';
import assert from 'node:assert/strict';
import { slimCount, slimFit, slimUploadRule } from './task-result-extras.ts';

test('slimCount keeps small whole numbers only', () => {
  assert.equal(slimCount(3), 3);
  assert.equal(slimCount('2'), 2);
  assert.equal(slimCount(0), 0);
  assert.equal(slimCount(null), null);
  assert.equal(slimCount(-1), null);
  assert.equal(slimCount('x'), null);
});

test('slimUploadRule keeps the known rule keys and drops the rest', () => {
  assert.deepEqual(
    slimUploadRule({ formats: ['JPG', 'exe', 'pdf'], minKb: 20, maxKb: '50', widthCm: 3.5, heightCm: 4.5, hint: ' JPG 20-50 KB ', evil: '<script>' }),
    { formats: ['jpg', 'pdf'], minKb: 20, maxKb: 50, widthCm: 3.5, heightCm: 4.5, hint: 'JPG 20-50 KB' },
  );
  assert.equal(slimUploadRule(null), null);
  assert.equal(slimUploadRule({ evil: 1 }), null);
  assert.equal(slimUploadRule({ maxKb: -5 }), null);
});

test('slimFit keeps the X-CC-Fit fields with safe notes', () => {
  assert.deepEqual(
    slimFit({ changed: true, ok: false, kb: 61.2, width: 200, height: 230, format: 'jpg', notes: ['resized', 'over_max', 'Bad Note!', 7], extra: 'x' }),
    { changed: true, ok: false, kb: 61.2, width: 200, height: 230, format: 'jpg', notes: ['resized', 'over_max'] },
  );
  assert.equal(slimFit('nope'), null);
  assert.deepEqual(slimFit({ ok: true }), { changed: false, ok: true, notes: [] });
});
