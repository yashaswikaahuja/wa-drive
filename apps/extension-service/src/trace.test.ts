/**
 * Run trace redaction (#466 S39): values and screenshots never reach the stored trace.
 */
import assert from 'node:assert/strict';
import { scrub } from './trace-scrub.ts';

const out = scrub({
  task: 'fill_form',
  fields: [{ selector: '#a', label: 'Name', value: 'Test Person', type: 'text' }, { selector: '#b', label: 'Empty', value: '' }],
  options: [{ value: 'M', text: 'Male' }, 'Female'],
  relation: { kind: 'constant', value: 'INDIVIDUAL' },
  result: { records: [{ selector: '#a', plannedValue: 'Test Person', actualValue: 'Test Person', result: 'filled' }] },
  image: 'data:image/jpeg;base64,AAAA',
  long: 'x'.repeat(7000),
  many: Array.from({ length: 900 }, (_, i) => i),
});
assert.equal(out.fields[0].value, '<11 chars>', 'a typed value is replaced by its length');
assert.equal(out.fields[0].label, 'Name');
assert.equal(out.fields[1].value, '', 'an empty value stays empty');
assert.equal(out.options[0].value, 'M', 'an option value belongs to the form');
assert.equal(out.relation.value, 'INDIVIDUAL', 'a plan constant belongs to the plan');
assert.equal(out.result.records[0].plannedValue, '<11 chars>');
assert.equal(out.result.records[0].actualValue, '<11 chars>');
assert.equal(out.image, '<27 chars>', 'a screenshot is replaced by its length');
assert.ok(out.long.length < 6100 && out.long.includes('<7000 chars>'), 'long text is cut and says how long it was');
assert.equal(out.many.length, 600, 'long lists are cut');
assert.ok(!JSON.stringify(out).includes('Test Person'));
console.log('trace.test.ts passed');