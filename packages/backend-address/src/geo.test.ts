import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, inIndia, kmSql } from './geo.js';

test('distanceKm: Patna to Gaya is about 90 km, a point to itself is 0', () => {
  const patna = { lat: 25.594, lng: 85.137 };
  const gaya = { lat: 24.796, lng: 85.008 };
  const km = distanceKm(patna, gaya);
  assert.ok(km > 85 && km < 95, `got ${km}`);
  assert.equal(distanceKm(patna, patna), 0);
  assert.equal(Math.round(distanceKm(patna, gaya)), Math.round(distanceKm(gaya, patna)));
});

test('inIndia: rejects missing, zero, swapped and foreign points', () => {
  assert.equal(inIndia({ lat: 25.6, lng: 85.1 }), true);
  assert.equal(inIndia({ lat: 85.1, lng: 25.6 }), false, 'swapped');
  assert.equal(inIndia({ lat: 0, lng: 0 }), false);
  assert.equal(inIndia({ lat: 51.5, lng: -0.1 }), false);
  assert.equal(inIndia({ lat: Number.NaN, lng: 85 }), false);
  assert.equal(inIndia(null), false);
});

test('kmSql takes SQL expressions as given', () => {
  const sql = kmSql('$1', '$2', 't.place_lat', 't.place_lng');
  assert.match(sql, /radians\(\(t\.place_lat\) - \(\$1\)\)/);
  assert.match(sql, /^\(12742 \* asin/);
});

test('districtBridgeKey: LGD and India Post district names meet', async () => {
  const { districtBridgeKey } = await import('./coordinates.js');
  assert.equal(districtBridgeKey('Pashchim Champaran'), districtBridgeKey('West Champaran'));
  assert.equal(districtBridgeKey('Purbi Champaran'), districtBridgeKey('EAST CHAMPARAN'));
  assert.equal(districtBridgeKey('Dakshin Dinajpur'), districtBridgeKey('South Dinajpur'));
  assert.notEqual(districtBridgeKey('Pashchim Champaran'), districtBridgeKey('Purbi Champaran'));
});
