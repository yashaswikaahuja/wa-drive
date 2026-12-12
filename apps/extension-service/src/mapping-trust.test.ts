/**
 * Only rows a person set are trusted for planning (#466 S7 S8 S11 S21 S26).
 */
import assert from 'node:assert/strict';
import { isTrustedRow, trustedEntry, trustedMappings, sameHost } from './mapping-trust.ts';

// UKSSSC-like entry: sync-written guesses next to one owner edit.
const entry = {
  _meta: { hostname: 'sssc.uk.gov.in' },
  'personal information': { profileKey: 'first_name', source: 'agent' },
  'month.formfield12': { profileKey: 'dob', source: 'agent' },
  'father name': { profileKey: 'father_name', source: 'manual' },
  'mobile': { profileKey: 'mobile', source: 'confirmed' },
  'remarks': { profileKey: null, source: 'seed' },
};
assert.equal(isTrustedRow(entry['personal information']), false);
assert.equal(isTrustedRow(entry['father name']), true);
assert.equal(isTrustedRow({ profileKey: null, source: 'manual' }), false, 'no key, nothing to trust');
assert.deepEqual(Object.keys(trustedEntry(entry)).sort(), ['_meta', 'father name', 'mobile']);
assert.deepEqual(trustedMappings({ a: entry, b: null }).b, {});

assert.equal(sameHost(entry, 'sssc.uk.gov.in'), true);
assert.equal(sameHost(entry, 'ibpsreg.ibps.in'), false);
assert.equal(sameHost({ x: { profileKey: 'name', source: 'manual' } }, 'ibpsreg.ibps.in'), false, 'entry without a host is never borrowed');

console.log('mapping-trust.test.ts passed');
