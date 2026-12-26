import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operatorTagKept, staleAutoTag, tagForSuggested } from './extraction.js';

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
// tagFile's SQL condition: empty, or ("Needs type" or the old automatic tag) with no operator mark.
function tagAfterRerun(tag: string | null, cache: any, result: any): string | null {
  const dt = cache?.document_type;
  const marked = !!(dt && typeof dt === 'object' && (dt.tagByOperator || dt.source === 'operator'));
  const prevAuto = staleAutoTag(cache);
  const replace = tag == null || ((tag === 'Needs type' || (prevAuto != null && tag === prevAuto)) && !marked);
  return replace ? tagForSuggested(result) : tag;
}

test('old plain-string row: a re-picked tag survives a same-label re-run and then a different one', () => {
  let cache: any = { document_type: 'form' }; // old row: the tag route cannot mark it
  let tag: string | null = 'Form'; // the operator re-picked the current label

  const first = { document_type: { value: 'form', source: 'document' } };
  tag = tagAfterRerun(tag, cache, first);
  assert.equal(tag, 'Form');
  if (operatorTagKept(tag, first, cache)) (first.document_type as any).tagByOperator = true;
  cache = first;
  assert.equal(cache.document_type.tagByOperator, true, 'marked when the old row is upgraded');

  const second = { document_type: { value: 'photo', source: 'document' } };
  tag = tagAfterRerun(tag, cache, second);
  assert.equal(tag, 'Form', 'the operator tag is unchanged');
});

test('old plain-string row with no real tag is not marked', () => {
  const result = { document_type: { value: 'photo', source: 'document' } };
  assert.equal(operatorTagKept('Photo', result, { document_type: 'other' }), true, 'a real tag on an old row is kept as the operator\'s');
  assert.equal(operatorTagKept(null, result, { document_type: 'other' }), false);
  assert.equal(operatorTagKept('Needs type', result, { document_type: 'other' }), false);
});