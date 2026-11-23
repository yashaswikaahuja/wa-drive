import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsQrStepRerun, QR_STEP_VERSION } from './extraction.js';

test('old Aadhaar results without the QR step are re-extracted once', () => {
  assert.equal(needsQrStepRerun({ document_type: { value: 'aadhaar' }, name: { value: 'x' } }), true);
  assert.equal(needsQrStepRerun({ document_type: { value: 'aadhaar', qrStep: 'v1' } }), true, 'v1 guessed the police station');
  assert.equal(needsQrStepRerun({ document_type: { value: 'aadhaar', qrStep: QR_STEP_VERSION } }), false);
  assert.equal(needsQrStepRerun({ document_type: { value: 'aadhaar', qrStep: 'unavailable' } }), false);
});

test('other documents and empty caches are left alone', () => {
  assert.equal(needsQrStepRerun({ document_type: { value: 'pan' } }), false);
  assert.equal(needsQrStepRerun({}), false);
  assert.equal(needsQrStepRerun(null), false);
});
