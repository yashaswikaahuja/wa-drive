import test from 'node:test';
import assert from 'node:assert/strict';
import { frontFirst, frontFirstInSlots, otherSide, planOtherSide, type SiblingsAnswer } from './cardSides.ts';

type Item = { id: string; side?: 'front' | 'back' | null };
const side = (i: Item) => i.side;
const ids = (list: Item[]) => list.map((i) => i.id);

test('front goes first, and the order is otherwise kept', () => {
  assert.deepEqual(ids(frontFirst([{ id: 'b', side: 'back' }, { id: 'f', side: 'front' }], side)), ['f', 'b']);
  assert.deepEqual(ids(frontFirst([{ id: 'f', side: 'front' }, { id: 'b', side: 'back' }], side)), ['f', 'b']);
  // Two fronts keep the order picked.
  assert.deepEqual(ids(frontFirst([{ id: 'f2', side: 'front' }, { id: 'f1', side: 'front' }], side)), ['f2', 'f1']);
});

test('with a side unknown the order is left alone', () => {
  const list: Item[] = [{ id: 'b', side: 'back' }, { id: 'x', side: null }];
  assert.deepEqual(ids(frontFirst(list, side)), ['b', 'x']);
  assert.deepEqual(ids(frontFirst([{ id: 'b', side: 'back' }, { id: 'u' }], side)), ['b', 'u']);
});

test('it returns a copy', () => {
  const list: Item[] = [{ id: 'a', side: 'front' }];
  assert.notEqual(frontFirst(list, side), list);
});

test('cards keep the places cards had, so a paper between two cards stays between them', () => {
  const list: Item[] = [{ id: 'back', side: 'back' }, { id: 'marksheet' }, { id: 'front', side: 'front' }];
  const out = frontFirstInSlots(list, (i) => i.id !== 'marksheet', side);
  assert.deepEqual(ids(out), ['front', 'marksheet', 'back']);
});

test('otherSide', () => {
  assert.equal(otherSide('front'), 'back');
  assert.equal(otherSide('back'), 'front');
});

const none = new Set<string>();
const answer = (over: Partial<SiblingsAnswer>): SiblingsAnswer => ({ type: 'aadhaar', side: 'front', orderedFileIds: ['f1', 'b1'], via: 'number', ...over });

test('the same card number: the other side is added without asking', () => {
  assert.deepEqual(planOtherSide('f1', answer({}), none, none), { kind: 'add', cardId: 'f1', siblingId: 'b1', side: 'back' });
});

test('opening the back: the missing side is the front', () => {
  const plan = planOtherSide('b1', answer({ side: 'back', orderedFileIds: ['b1', 'f1'] }), none, none);
  assert.deepEqual(plan, { kind: 'add', cardId: 'b1', siblingId: 'f1', side: 'front' });
});

test('matched by name only: ask', () => {
  assert.equal(planOtherSide('f1', answer({ via: 'name' }), none, none).kind, 'ask');
});

test('an old backend does not say how: ask, never add silently', () => {
  assert.equal(planOtherSide('f1', answer({ via: undefined }), none, none).kind, 'ask');
  assert.equal(planOtherSide('f1', answer({ via: null }), none, none).kind, 'ask');
});

test('no other side found: missing, and which side', () => {
  assert.deepEqual(planOtherSide('f1', answer({ orderedFileIds: ['f1'], via: null }), none, none), { kind: 'missing', cardId: 'f1', side: 'back' });
});

test('the other side is already in the document: nothing to do', () => {
  assert.equal(planOtherSide('f1', answer({}), new Set(['f1', 'b1']), none).kind, 'none');
});

test('a side the operator said no to is not asked again', () => {
  assert.equal(planOtherSide('f1', answer({ via: 'name' }), new Set(['f1']), new Set(['b1'])).kind, 'none');
});

test('not a card, or the server could not tell, or no answer: nothing to do', () => {
  assert.equal(planOtherSide('m1', answer({ type: null, side: null, orderedFileIds: ['m1'], via: null }), none, none).kind, 'none');
  assert.equal(planOtherSide('f1', answer({ side: null }), none, none).kind, 'none');
  assert.equal(planOtherSide('f1', null, none, none).kind, 'none');
});
