import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPersonName, MAX_MOVE_FILES, parseMoveBody, personKeyOf } from './personFolders.js';

const P = '11111111-2222-3333-4444-555555555555';

test('person key matches the extraction person_key normalisation', () => {
  assert.equal(personKeyOf('Ramesh  Kumar'), 'rameshkumar');
  assert.equal(personKeyOf('R. K. Singh-2'), 'rksingh');
  assert.equal(personKeyOf('राम कुमार'), 'रामकुमार');
});

test('rename names: trimmed, 2 to 120 characters, needs a letter', () => {
  assert.equal(cleanPersonName('  Sunita   Devi '), 'Sunita Devi');
  assert.equal(cleanPersonName('A'), null);
  assert.equal(cleanPersonName('12345'), null);
  assert.equal(cleanPersonName('x'.repeat(121)), null);
  assert.equal(cleanPersonName(undefined), null);
});

test('move body: unique ids, person id or null', () => {
  assert.deepEqual(parseMoveBody({ fileIds: ['a', 'a', 'b'], personId: P }), { fileIds: ['a', 'b'], personId: P });
  assert.deepEqual(parseMoveBody({ fileIds: ['a'], personId: null }), { fileIds: ['a'], personId: null });
  assert.deepEqual(parseMoveBody({ fileIds: ['a'] }), { fileIds: ['a'], personId: null });
});

test('move body: rejects bad input', () => {
  assert.ok('error' in parseMoveBody({ fileIds: [] }));
  assert.ok('error' in parseMoveBody({ fileIds: ['a'], personId: 'not-a-uuid' }));
  assert.ok('error' in parseMoveBody({ fileIds: ['a'], personId: 5 }));
  assert.ok('error' in parseMoveBody({ fileIds: Array.from({ length: MAX_MOVE_FILES + 1 }, (_, i) => `f${i}`) }));
  assert.ok('error' in parseMoveBody(null));
});
