import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleProposedType } from './extraction.js';

test('a seed alias from the rule maker becomes the seed type', () => {
  assert.deepEqual(settleProposedType('ayushman_card', null), { type: 'ayushman', seed: true });
  assert.deepEqual(settleProposedType('aadhar_card', 'aadhaar'), { type: 'aadhaar', seed: true });
  assert.deepEqual(settleProposedType('pan', null), { type: 'pan', seed: true });
});

test('a new type is learned only when the classifier did not name a seed type', () => {
  assert.deepEqual(settleProposedType('electricity_bill', null), { type: 'electricity_bill', seed: false });
  assert.equal(settleProposedType('marksheet_unknown', 'marksheet_12th'), null, 'disagreement goes to the operator');
  assert.equal(settleProposedType('other', null), null);
  assert.equal(settleProposedType('???', null), null);
});
