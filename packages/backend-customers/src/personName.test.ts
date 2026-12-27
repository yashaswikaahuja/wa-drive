import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from './personName.js';

test('a name is text: strings, numbers, a field object value', () => {
  assert.equal(textOf('  Test Person '), 'Test Person');
  assert.equal(textOf({ value: 'Test Person', source: 'document' }), 'Test Person');
  assert.equal(textOf(42), '42');
  assert.equal(textOf({ value: 7 }), '7');
});

test('never "[object Object]": objects without a text value are empty', () => {
  assert.equal(textOf({ value: '', source: 'document' }), '');
  assert.equal(textOf({ value: { value: 'nested' } }), '');
  assert.equal(textOf({ source: 'document' }), '');
  assert.equal(textOf(['a']), '');
  assert.equal(textOf(null), '');
  assert.equal(textOf(undefined), '');
  assert.equal(textOf(true), '');
  assert.equal(textOf(NaN), '');
});
