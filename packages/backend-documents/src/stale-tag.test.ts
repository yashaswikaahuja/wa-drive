import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operatorTagKept, staleAutoTag } from './extraction.js';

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

test("after a re-run, a tag that survived and is not the new automatic one is the operator's", () => {
  const photo = { document_type: { value: 'photo', source: 'document' } };
  assert.equal(operatorTagKept('Photo', photo, null), false, 'the re-run wrote it');
  assert.equal(operatorTagKept('Other', photo, null), true, 'kept: an old plain-string row re-tagged by hand');
  assert.equal(operatorTagKept(null, photo, null), false);
  assert.equal(operatorTagKept('Needs type', photo, null), false);
  assert.equal(operatorTagKept('Photo', photo, { document_type: { value: 'other', tagByOperator: true } }), true, 'marked while the AI worked');
});