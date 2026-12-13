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

// ── The pipeline records boxes the same way the in-page fill did (#466 S38) ──
{
  const { mergeFieldSync } = await import('./mapping-sync.ts');
  const all: any = { f1: { gender: { profileKey: 'gender', source: 'manual', label: 'Gender' } } };
  mergeFieldSync(all, 'f1', {
    gender: { profileKey: 'sex', label: 'Gender', delta: { fills: 1 } },
    name: { profileKey: 'name', relation: { kind: 'identity' }, label: 'Name', delta: { fills: 1 } },
    purpose: { profileKey: null, label: 'Purpose' },
  }, { hostname: 'example.gov.in' }, (info: any) => (Array.isArray(info.options) ? info.options : null));
  assert.equal(all.f1.gender.profileKey, 'gender', 'an owner row is not overwritten');
  assert.equal(all.f1.name.source, 'agent', 'a new row with a key is an agent proposal');
  assert.equal(all.f1.purpose.source, 'seed', 'a new row without a key is a seed');
  assert.equal(all.f1._meta.hostname, 'example.gov.in');
  assert.equal(trustedEntry(all.f1).name, undefined, 'the proposal is not trusted for planning');
}
