import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEARBY_WINDOW_MS, personNameOf, planPins, type PhoneFile } from './person-filing.js';

const MIN = 60_000;
const f = (id: string, atMin: number, personId: string | null = null, source: PhoneFile['source'] = null): PhoneFile =>
  ({ id, at: atMin * MIN, personId, source });

test('a photo next to one person\'s named document is pinned to that person', () => {
  const files = [f('aadhaar', 0, 'ramesh', 'name'), f('photo', 2)];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), [{ id: 'photo', personId: 'ramesh', source: 'nearby' }]);
});

test('family burst (ration / Ayushman): two people nearby leaves the photo in Unsorted', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('a2', 5, 'sunita', 'name'), f('photo', 6)];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), []);
});

test('a pin is dropped when a second person\'s document lands in the window', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('photo', 2, 'ramesh', 'nearby'), f('a2', 10, 'sunita', 'name')];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), [{ id: 'photo', personId: null, source: null }]);
});

test('outside the 30 min window nothing is pinned', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('photo', NEARBY_WINDOW_MS / MIN + 1)];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), []);
});

test('a phone with one person gets every unnamed file', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('old-photo', -5000)];
  assert.deepEqual(planPins(files, ['ramesh']), [{ id: 'old-photo', personId: 'ramesh', source: 'only_person' }]);
});

test('only_person is undone when the phone gets a second person', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('x', -5000, 'ramesh', 'only_person'), f('a2', -10, 'sunita', 'name')];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), [{ id: 'x', personId: null, source: null }]);
});

test('operator moves and name links are never changed', () => {
  const files = [f('a1', 0, 'ramesh', 'name'), f('moved', 1, 'sunita', 'operator')];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), []);
  assert.deepEqual(planPins(files, ['ramesh']), []);
});

test('a deleted person is not an anchor', () => {
  const files = [f('a1', 0, 'gone', 'name'), f('photo', 1)];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), []);
});

test('an operator-moved file is an anchor for nearby photos', () => {
  const files = [f('moved', 0, 'sunita', 'operator'), f('photo', 3)];
  assert.deepEqual(planPins(files, ['ramesh', 'sunita']), [{ id: 'photo', personId: 'sunita', source: 'nearby' }]);
});

test('a deleted person\'s documents (operator-held Unsorted) never go to the remaining person', () => {
  const files = [f('their-aadhaar', 0, null, 'operator'), f('photo', 1)];
  assert.deepEqual(planPins(files, ['ramesh']), [{ id: 'photo', personId: 'ramesh', source: 'only_person' }]);
});

test('personNameOf: names come only from typed documents', () => {
  assert.equal(personNameOf({ document_type: { value: 'aadhaar' }, name: { value: 'Ramesh Kumar' } }), 'Ramesh Kumar');
  assert.equal(personNameOf({ document_type: { value: 'photo' }, name: { value: 'X Y' } }), '');
  assert.equal(personNameOf({ document_type: { value: 'signature' }, name: 'X Y' }), '');
  assert.equal(personNameOf({ needs_type: true, name: { value: 'X Y' } }), '');
  assert.equal(personNameOf({ document_type: 'pan', name: 'A' }), '');
  assert.equal(personNameOf(null), '');
});
