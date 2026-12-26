import test from 'node:test';
import assert from 'node:assert/strict';
import { setPool } from '@cybercontrol/backend-core';
import { cacheExtraction } from './extraction.js';

// From #562: a fake pool whose cache write can fail or save nothing. The write must report it,
// roll back, write no tag and hand the connection back healthy. (Real Postgres: the DB tests.)
const calls: string[] = [];
let insert: 'saves' | 'fails' | 'not-ours' = 'saves';
let released: unknown[] = [];
setPool({
  async connect() {
    return {
      async query(sql: string) {
        calls.push(sql);
        if (/INSERT INTO extraction_cache/.test(sql)) {
          if (insert === 'fails') throw new Error('connection reset');
          return { rows: [], rowCount: insert === 'saves' ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      },
      release(broken?: unknown) { released.push(broken); },
    };
  },
  async query(sql: string) { calls.push(sql); return { rows: [], rowCount: 0 }; },
} as any);

const aadhaar = { document_type: { value: 'aadhaar', source: 'document' } };
const reset = (mode: typeof insert) => { calls.length = 0; released = []; insert = mode; };

test('a saved result reports true, tags and commits', async () => {
  reset('saves');
  assert.equal(await cacheExtraction('f1', 'ws-a', aadhaar), true);
  assert.ok(calls.some((s) => /UPDATE drive_files SET tag/.test(s)));
  assert.ok(calls.includes('COMMIT'));
  assert.deepEqual(released, [false]);
});

test('a failed cache write reports false, rolls back and writes no tag', async () => {
  reset('fails');
  assert.equal(await cacheExtraction('f1', 'ws-a', aadhaar), false);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
  assert.ok(!calls.some((s) => /UPDATE drive_files SET tag/.test(s)), 'no tag without a stored result');
  assert.deepEqual(released, [false], 'a clean rollback returns the connection to the pool');
});

test("another workspace's row (nothing saved) reports false and writes no tag", async () => {
  reset('not-ours');
  assert.equal(await cacheExtraction('f1', 'ws-a', aadhaar), false);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.some((s) => /UPDATE drive_files SET tag/.test(s)));
});
