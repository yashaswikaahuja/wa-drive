import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstResultFor, operatorOwnsTag, rerunTag, staleAutoTag } from './extraction.js';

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

/**
 * One re-run as saveRerunResult does it under the file's row lock: decide the mark and the tag
 * from the current tag and stored result, then write both.
 */
function rerun(state: { tag: string | null; cache: any }, result: any): { tag: string | null; cache: any } {
  const next = structuredClone(result);
  if (operatorOwnsTag(state.tag, result, state.cache)) next.document_type.tagByOperator = true;
  return { tag: rerunTag(state.tag, result, state.cache), cache: next };
}
const photo = { document_type: { value: 'photo', source: 'document' } };
const form = { document_type: { value: 'form', source: 'document' } };

test('object row: the old automatic tag is replaced, a hand-set tag is kept and marked', () => {
  let s = { tag: 'Form' as string | null, cache: structuredClone(form) as any };
  s = rerun(s, photo);
  assert.equal(s.tag, 'Photo', 'old automatic tag replaced');
  assert.equal(s.cache.document_type.tagByOperator, undefined);

  s = { tag: 'Aadhaar', cache: structuredClone(form) };
  s = rerun(s, photo);
  assert.equal(s.tag, 'Aadhaar');
  assert.equal(s.cache.document_type.tagByOperator, true, 'a tag that is neither empty nor automatic is the operator\'s');

  assert.equal(operatorOwnsTag(null, photo, form), false);
  assert.equal(operatorOwnsTag('Needs type', photo, form), false);
  assert.equal(operatorOwnsTag('Photo', photo, null), true, 'no stored result: a real tag equal to the new label is the operator\'s');
  assert.equal(operatorOwnsTag(null, photo, null), false);
  assert.equal(operatorOwnsTag('Photo', photo, { document_type: { value: 'other', tagByOperator: true } }), true, 'marked by the route');
});

test('old plain-string row: a re-picked tag survives a same-label re-run and then a different one', () => {
  let s = { tag: 'Form' as string | null, cache: { document_type: 'form' } as any };
  s = rerun(s, form);
  assert.equal(s.tag, 'Form');
  assert.equal(s.cache.document_type.tagByOperator, true, 'marked when the old row is upgraded');
  s = rerun(s, photo);
  assert.equal(s.tag, 'Form', 'the operator tag is unchanged');
});

test("old plain-string row starting empty or Needs type: the re-run's own tag is not marked", () => {
  for (const start of [null, 'Needs type']) {
    let s = { tag: start as string | null, cache: { document_type: 'other' } as any };
    s = rerun(s, photo);
    assert.equal(s.tag, 'Photo', `${start}: the re-run wrote its tag`);
    assert.equal(s.cache.document_type.tagByOperator, undefined, `${start}: not the operator's`);
    s = rerun(s, form);
    assert.equal(s.tag, 'Form', `${start}: a later re-run still updates it`);
  }
});

test('old plain-string row with an old AI tag: kept (it cannot be told from a hand pick)', () => {
  let s = { tag: 'Other' as string | null, cache: { document_type: 'other' } as any };
  s = rerun(s, photo);
  assert.equal(s.tag, 'Other');
  assert.equal(s.cache.document_type.tagByOperator, true);
});
test('rerunTag: what a re-run may replace', () => {
  const formCache = { document_type: { value: 'form', source: 'document' } };
  assert.equal(rerunTag(null, photo, formCache), 'Photo');
  assert.equal(rerunTag('', photo, formCache), 'Photo');
  assert.equal(rerunTag('Needs type', photo, formCache), 'Photo');
  assert.equal(rerunTag('Form', photo, formCache), 'Photo', 'the old automatic tag');
  assert.equal(rerunTag('Aadhaar', photo, formCache), 'Aadhaar', 'a hand-set tag');
  assert.equal(rerunTag('Form', photo, { document_type: { value: 'form', tagByOperator: true } }), 'Form', 'marked');
  assert.equal(rerunTag('Needs type', photo, { document_type: { value: 'other', tagByOperator: true } }), 'Needs type', 'a marked Needs type too');
  assert.equal(rerunTag('Form', photo, { document_type: 'form' }), 'Form', 'old plain-string row');
});
test('firstResultFor: a real tag already on the file marks the first stored result', () => {
  const r = { document_type: { value: 'photo', source: 'document' }, name: { value: 'x' } };
  assert.equal(firstResultFor(r, 'Photo').document_type.tagByOperator, true, 'hand-set, even the same label');
  assert.equal(firstResultFor(r, 'Aadhaar').document_type.tagByOperator, true);
  assert.equal(firstResultFor(r, null), r, 'no tag: as is');
  assert.equal(firstResultFor(r, ''), r);
  assert.equal(firstResultFor(r, '  '), r);
  assert.equal(firstResultFor(r, 'Needs type'), r, 'the placeholder is not a choice');
  assert.equal(r.document_type.hasOwnProperty('tagByOperator'), false, 'the input is not changed');
  const legacy = { document_type: 'photo' };
  assert.equal(firstResultFor(legacy, 'Photo'), legacy, 'a plain-string type is stored as it is');
  assert.equal(firstResultFor({}, 'Photo').document_type, undefined);
});