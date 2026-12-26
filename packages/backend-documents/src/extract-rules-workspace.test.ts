import test from 'node:test';
import assert from 'node:assert/strict';
import { setPool } from '@cybercontrol/backend-core';
import { getExtractFieldsForType, invalidateExtractMapsCache, saveExtractRule } from './doc-extract-maps.js';

// Two cafes with their own learned rules; B is the newest workspace.
const stored: Record<string, any> = {
  'ws-a': { pay_slip: ['name', 'pan_number'] },
  'ws-b': { electricity_bill: ['name', 'address'] },
};
const writes: Array<{ ws: string; maps: any }> = [];
setPool({
  async query(sql: string, params: any[] = []) {
    if (/WHERE id = \$1/.test(sql) && /documentExtractMaps' AS maps/.test(sql)) return { rows: [{ maps: stored[params[0]] ?? null }] };
    // The old unscoped read: "newest workspace with maps".
    if (/documentExtractMaps' AS maps/.test(sql)) return { rows: [{ maps: stored['ws-b'] }] };
    if (/SET settings = jsonb_set\(\s*jsonb_set/.test(sql)) {
      writes.push({ ws: params[1], maps: JSON.parse(params[0]) });
      stored[params[1]] = JSON.parse(params[0]);
      return { rows: [] };
    }
    return { rows: [] };
  },
} as any);

test('each workspace reads its own learned rules', async () => {
  invalidateExtractMapsCache();
  assert.deepEqual(await getExtractFieldsForType('pay_slip', 'ws-a'), ['name', 'pan_number']);
  assert.deepEqual(await getExtractFieldsForType('pay_slip', 'ws-b'), [], 'B has no pay_slip rule');
  assert.deepEqual(await getExtractFieldsForType('electricity_bill', 'ws-a'), [], "A does not get B's rule");
  assert.ok((await getExtractFieldsForType('pan', 'ws-a')).includes('pan_number'), 'seed maps still apply');
});

test('saving a rule keeps only this workspace\'s rules plus the new one', async () => {
  writes.length = 0;
  await saveExtractRule('ws-a', 'salary_slip', ['name', 'bank_account_number']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.ws, 'ws-a');
  assert.deepEqual(writes[0]!.maps, { pay_slip: ['name', 'pan_number'], salary_slip: ['name', 'bank_account_number'] });
  assert.equal('electricity_bill' in writes[0]!.maps, false, "B's rules are not copied into A");
});
