import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlaceText, keySimilarity, normalizePincode, placeKey, postOfficeDisplay, postOfficeKey, transliterateDevanagari } from './normalize.js';

test('address labels are removed', () => {
  assert.equal(cleanPlaceText('Vill. Rampur'), 'rampur');
  assert.equal(cleanPlaceText('P.O. - Rampur'), 'rampur');
  assert.equal(cleanPlaceText('P.S. Sadar'), 'sadar');
  assert.equal(cleanPlaceText('Dist: Purnia'), 'purnia');
  assert.equal(cleanPlaceText('Pokhra'), 'pokhra');
});

test('spelling variants share a key', () => {
  assert.equal(placeKey('Rampura'), placeKey('RAMPUR'));
  assert.equal(placeKey('Purnea'), placeKey('Purnia'));
  assert.equal(placeKey('Bhagalpur'), placeKey('bagalpur'));
  assert.equal(placeKey('Chhapra'), placeKey('Chapra'));
});

test('Devanagari input matches the English name', () => {
  assert.equal(transliterateDevanagari('रामपुर'), 'raampur');
  assert.equal(placeKey('ग्राम रामपुर'), placeKey('Rampur'));
  assert.equal(placeKey('पूर्णिया'), placeKey('Purnia'));
  assert.ok(keySimilarity(placeKey('भागलपुर'), placeKey('Bhagalpur')) >= 0.6);
});

test('post office class suffix is dropped', () => {
  assert.equal(postOfficeDisplay('Rampur B.O'), 'Rampur');
  assert.equal(postOfficeDisplay('Purnia H.O'), 'Purnia');
  assert.equal(postOfficeKey('Rampur B.O'), postOfficeKey('rampur'));
});

test('pincode validation', () => {
  assert.equal(normalizePincode('854 301'), '854301');
  assert.equal(normalizePincode('054301'), null);
  assert.equal(normalizePincode('85430'), null);
});

test('keySimilarity matches pg_trgm on simple cases', () => {
  assert.equal(keySimilarity('rampur', 'rampur'), 1);
  assert.equal(keySimilarity('', 'rampur'), 0);
  assert.ok(keySimilarity('rampur', 'rampr') > 0.4);
});
