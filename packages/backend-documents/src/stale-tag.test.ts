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

// A copy of the condition in tagFile's UPDATE (extraction.ts, with NOT_OPERATOR_TAGGED). Keep the
// two in step: the tests below drive a whole re-run with it.
function tagAfterRerun(tag: string | null, cache: any, result: any): string | null {
  const dt = cache?.document_type;
  const marked = !!(dt && typeof dt === 'object' && (dt.tagByOperator || dt.source === 'operator'));
  const prevAuto = staleAutoTag(cache);
  const replace = tag == null || ((tag === 'Needs type' || (prevAuto != null && tag === prevAuto)) && !marked);
  return replace ? tagForSuggested(result) : tag;
}

/** One re-run as recoverStuckExtractions does it: tag before, tagFile, tag after, mark, new cache. */
function rerun(state: { tag: string | null; cache: any }, result: any): { tag: string | null; cache: any } {
  const tagBefore = state.tag;
  const tagAfter = tagAfterRerun(tagBefore, state.cache, result);
  const next = structuredClone(result);
  if (operatorTagKept({ tagBefore, tagAfter }, result, state.cache)) next.document_type.tagByOperator = true;
  return { tag: tagAfter, cache: next };
}

const photo = { document_type: { value: 'photo', source: 'document' } };
const form = { document_type: { value: 'form', source: 'document' } };

test("object row: a tag that survived and is not the new automatic one is the operator's", () => {
  assert.equal(operatorTagKept({ tagBefore: null, tagAfter: 'Photo' }, photo, null), false, 'the re-run wrote it');
  assert.equal(operatorTagKept({ tagBefore: 'Other', tagAfter: 'Other' }, photo, null), true, 'kept a hand-set tag');
  assert.equal(operatorTagKept({ tagBefore: null, tagAfter: null }, photo, null), false);
  assert.equal(operatorTagKept({ tagBefore: 'Needs type', tagAfter: 'Needs type' }, photo, null), false);
  assert.equal(
    operatorTagKept({ tagBefore: 'Photo', tagAfter: 'Photo' }, photo, { document_type: { value: 'other', tagByOperator: true } }),
    true, 'marked while the AI worked',
  );
});

test('old plain-string row: a re-picked tag survives a same-label re-run and then a different one', () => {
  let s = { tag: 'Form' as string | null, cache: { document_type: 'form' } as any }; // the route cannot mark it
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

test('old plain-string row re-tagged by hand while the re-run worked is the operator\'s', () => {
  // tagBefore empty, but the tag read after is neither empty nor the one the re-run wrote.
  assert.equal(operatorTagKept({ tagBefore: null, tagAfter: 'Aadhaar' }, photo, { document_type: 'other' }), true);
});
