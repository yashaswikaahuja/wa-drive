import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiGuessOf, markOperatorType } from './extraction.js';

test('the AI type is kept when the operator sets the type', () => {
  assert.deepEqual(
    aiGuessOf({ document_type: { value: 'form', source: 'document', confidence: 0.9 } }),
    { value: 'form', confidence: 0.9, needsType: false },
  );
  assert.deepEqual(
    aiGuessOf({ document_type: { value: 'other', source: 'ai', confidence: 0.4 }, needs_type: true }),
    { value: 'other', confidence: 0.4, needsType: true },
  );
});

test('a second correction keeps the first AI guess', () => {
  const first = { value: 'photo', confidence: 0.8, needsType: false };
  assert.deepEqual(aiGuessOf({ document_type: { value: 'aadhaar', source: 'operator', aiGuess: first } }), first);
  assert.equal(aiGuessOf({ document_type: { value: 'aadhaar', source: 'operator' } }), null);
});

test('no AI result, no guess', () => {
  assert.equal(aiGuessOf(null), null);
  assert.equal(aiGuessOf({}), null);
  assert.equal(aiGuessOf({ document_type: 'pan' }), null);
  assert.deepEqual(aiGuessOf({ document_type: { value: 'pan' } }), { value: 'pan', confidence: null, needsType: false });
});

test('markOperatorType: the operator\'s marks, and via ai only when an AI app chose the type', () => {
  const now = new Date('2026-12-28T00:00:00Z');
  const s: any = { document_type: { value: 'pan', confidence: 0.4, source: 'ai' } };
  markOperatorType(s, { operatorId: 'u1', aiGuess: { value: 'other', confidence: 0.4, needsType: true }, via: 'ai', now });
  assert.deepEqual(s.document_type, {
    value: 'pan', confidence: 1, source: 'operator', needsReview: false, decision: 'known',
    correctedAt: '2026-12-28T00:00:00.000Z', correctedBy: 'u1', aiGuess: { value: 'other', confidence: 0.4, needsType: true }, via: 'ai',
  });
  const p: any = { document_type: { value: 'pan' } };
  markOperatorType(p, { operatorId: 'u2', now });
  assert.equal('via' in p.document_type, false, 'a person\'s choice has no via');
  markOperatorType({}, { via: 'ai' }); // no result: nothing to mark, no throw
});
