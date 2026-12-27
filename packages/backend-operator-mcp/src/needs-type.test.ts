import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_TYPE_SQL, needsTypeOf } from './tools.js';

test("needsType follows the Hub's rule: no tag, the Needs type tag, or a needs_type result", () => {
  assert.equal(needsTypeOf(null, { document_type: { value: 'pay_slip' } }), true, 'an untagged learned type (was false)');
  assert.equal(needsTypeOf('', {}), true);
  assert.equal(needsTypeOf('   ', {}), true);
  assert.equal(needsTypeOf('Needs type', {}), true);
  assert.equal(needsTypeOf('Other', { needs_type: true }), true);
  assert.equal(needsTypeOf('Other', { needs_type: 'true' }), true);
  assert.equal(needsTypeOf('Aadhaar', { document_type: { value: 'aadhaar' } }), false);
  assert.equal(needsTypeOf('Salary Slip', { needs_type: false }), false);
  assert.equal(needsTypeOf('Photo', null), false);
});

test('the needsType filter uses the same rule', () => {
  assert.match(NEEDS_TYPE_SQL, /coalesce\(btrim\(f\.tag\), ''\) = ''/, 'no tag, blank included');
  assert.match(NEEDS_TYPE_SQL, /f\.tag = 'Needs type'/);
  assert.match(NEEDS_TYPE_SQL, /needs_type/);
});
