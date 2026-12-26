import test from 'node:test';
import assert from 'node:assert/strict';
import { setPool } from '@cybercontrol/backend-core';
import { cacheExtraction } from './extraction.js';

// A pool whose cache INSERT fails: the write must report it, roll back and write no tag.
const calls: string[] = [];
let failInsert = false;
let released: unknown[] = [];
setPool({
  async connect() {
    return {
      async query(sql: string) {
        calls.push(sql);
        if (failInsert && /INSERT INTO extraction_cache/.test(sql)) throw new Error('connection reset');
        return { rows: [] };
      },
      release(broken?: unknown) { released.push(broken); },
    };
  },
  async query(sql: string) { calls.push(sql); return { rows: [] }; },
} as any);

const aadhaar = { document_type: { value: 'aadhaar', source: 'document' } };

test('a saved result reports true and commits', async () => {
  calls.length = 0; released = []; failInsert = false;
  assert.equal(await cacheExtraction('f1', 'ws-a', aadhaar), true);
  assert.ok(calls.includes('COMMIT'));
  assert.deepEqual(released, [false]);
});

test('a failed cache write reports false, rolls back and writes no tag', async () => {
  calls.length = 0; released = []; failInsert = true;
  assert.equal(await cacheExtraction('f1', 'ws-a', aadhaar), false);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
  assert.ok(!calls.some((s) => /UPDATE drive_files SET tag/.test(s)), 'no tag without a stored result');
  assert.deepEqual(released, [false], 'a clean rollback returns the connection to the pool');
});
