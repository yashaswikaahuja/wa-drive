import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiGuessOf } from './extraction.js';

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
