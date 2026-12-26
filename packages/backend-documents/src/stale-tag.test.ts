import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleAutoTag } from './extraction.js';

test('a re-run may replace the tag the earlier automatic result wrote', () => {
  assert.equal(staleAutoTag({ document_type: { value: 'other', source: 'ai', confidence: 0.9 }, needs_type: true }), 'Other');
  assert.equal(staleAutoTag({ document_type: { value: 'form', source: 'document' } }), 'Form');
  assert.equal(
    staleAutoTag({ document_type: { value: 'pay_slip', source: 'document' }, document_label: { value: 'Salary  Slip' } }),
    'Salary Slip',
  );
});

test('never the tag of an operator-set type, nor without an earlier result', () => {
  assert.equal(staleAutoTag({ document_type: { value: 'aadhaar', source: 'operator' } }), null);
  assert.equal(staleAutoTag({ document_type: { value: 'form', source: 'document', tagByOperator: true } }), null, 'operator re-picked the same tag');
  assert.equal(staleAutoTag(null), null);
  assert.equal(staleAutoTag({ document_type: 'form' }), null, 'an old plain-string type cannot carry the operator mark');
});
