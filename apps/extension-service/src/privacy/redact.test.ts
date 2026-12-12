/**
 * Customer values never leave the fill path in clear (#466 F30, F55, S20).
 */
import assert from 'node:assert/strict';
import { maskValue, shapeOf, redactRecords, redactTaskPayload, redactingRun } from './redact.ts';
import { respondToMcp } from '../http/mcp-rpc.ts';

// Dummy values only (repo rule): 98765XXXXX-style numbers, not real customer data.
assert.equal(maskValue('987650001234'), 'XXXXXXXX1234');
assert.equal(maskValue('Rohit'), 'R****');
assert.equal(maskValue(''), '');
assert.equal(shapeOf('15/08/1990'), '99/99/9999');
assert.equal(shapeOf('Test Cafe'), 'Aaaa Aaaa');
assert.equal(shapeOf('a.b@example.com'), 'a.a@aaaaaaa.aaa');
assert.equal(shapeOf('राम'), '***');

const recs = redactRecords([
  { selector: '#m', label: 'Mobile', result: 'filled', plannedValue: '9876500012', actualValue: '9876500012', value: '9876500012', matchBy: 'label' },
  { selector: '#c', result: 'skipped', failReason: 'human_gate:captcha' },
  null,
], shapeOf) as any[];
assert.equal(recs[0].plannedValue, '9999999999');
assert.equal(recs[0].actualValue, '9999999999');
assert.equal(recs[0].value, '9999999999');
assert.equal(recs[0].label, 'Mobile');
assert.equal(recs[0].matchBy, 'label');
assert.equal(recs[1].failReason, 'human_gate:captcha');
assert.equal(recs[2], null);

const payload = redactTaskPayload({ ok: true, result: { ok: true, records: [{ plannedValue: '987650001234', actualValue: '987650001234' }] } });
assert.equal(payload.result.records[0].plannedValue, 'XXXXXXXX1234');

// MCP fill_form and fill results reach the agent masked.
const run = async (_ws: string, body: any) => ({
  status: 200,
  payload: { ok: true, result: { ok: true, task: body.task, records: [{ selector: '#a', result: 'filled', plannedValue: '987650001234', actualValue: '987650001234' }] } },
});
for (const name of ['fill_form', 'fill']) {
  const out: any = await respondToMcp({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: { profileId: 'p1', fields: [{ selector: '#a', value: '987650001234' }] } },
  }, 'ws-1', redactingRun(run));
  const text = out.body.result.content[0].text;
  assert.ok(!text.includes('987650001234'), `${name} result leaks the value`);
  assert.ok(text.includes('XXXXXXXX1234'), `${name} result keeps the masked value`);
}

console.log('redact.test.ts passed');
