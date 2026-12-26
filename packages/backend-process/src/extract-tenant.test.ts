import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { setPool } from '@cybercontrol/backend-core';
import router from './routes.js';

// Fake pool: cafe A owns file-a; cafe B owns file-b. Each has a cached Aadhaar extraction.
const calls: Array<{ sql: string; params: any[] }> = [];
const owners: Record<string, string> = { 'file-a': 'ws-a', 'file-b': 'ws-b' };
const fakePool: any = {
  async query(sql: string, params: any[] = []) {
    calls.push({ sql, params });
    if (/FROM drive_files WHERE \(id::text = \$1 OR drive_file_id = \$1\) AND workspace_id = \$2/.test(sql)) {
      return { rows: owners[params[0]] === params[1] ? [{ '?column?': 1 }] : [] };
    }
    if (/SELECT suggested FROM extraction_cache WHERE file_id = \$1 AND workspace_id = \$2/.test(sql)) {
      const ok = owners[params[0]] === params[1];
      return { rows: ok ? [{ suggested: { aadhaar_number: { value: `secret-of-${params[0]}` }, document_type: { value: 'aadhaar', qrStep: 'v2' } } }] : [] };
    }
    // cacheExtraction writes the tag only when its upsert saved a row.
    if (/INSERT INTO extraction_cache/.test(sql)) return { rows: [], rowCount: 1 };
    return { rows: [] };
  },
  // cacheExtraction runs in a transaction (it locks the file row first): a client that records
  // into the same calls list, so the checks below still see its statements.
  async connect() {
    return { query: (sql: string, params: any[] = []) => fakePool.query(sql, params), release() {} };
  },
};
setPool(fakePool);

async function post(user: any, body: any) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.user = user; next(); });
  app.use('/api/process', router);
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const r = await fetch(`http://127.0.0.1:${port}/api/process/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  } finally {
    server.close();
  }
}

test("a cafe cannot read another cafe's cached extraction", async () => {
  calls.length = 0;
  const r = await post({ workspaceId: 'ws-a', userId: 'u-a' }, { fileId: 'file-b' });
  assert.equal(r.status, 404);
  assert.doesNotMatch(JSON.stringify(r.body), /secret-of-file-b/);
  assert.ok(!calls.some((c) => /extraction_cache/.test(c.sql)), 'cache must not be read for a foreign file');
});

test('a cafe reads its own cached extraction, scoped by workspace', async () => {
  calls.length = 0;
  const r = await post({ workspaceId: 'ws-a', userId: 'u-a' }, { fileId: 'file-a' });
  assert.equal(r.status, 200);
  assert.equal(r.body.cached, true);
  assert.equal(r.body.suggested.aadhaar_number.value, 'secret-of-file-a');
  const read = calls.find((c) => /FROM extraction_cache/.test(c.sql));
  assert.deepEqual(read?.params, ['file-a', 'ws-a']);
});

test('no workspace on the request is refused', async () => {
  const r = await post({ userId: 'u-x' }, { fileId: 'file-a' });
  assert.equal(r.status, 401);
});

test('cache writes never take over another workspace row', async () => {
  const { cacheExtraction } = await import('@cybercontrol/backend-documents');
  calls.length = 0;
  await cacheExtraction('file-b', 'ws-a', { document_type: { value: 'aadhaar' } });
  const insert = calls.find((c) => /INSERT INTO extraction_cache/.test(c.sql));
  assert.match(insert!.sql, /WHERE extraction_cache\.workspace_id = EXCLUDED\.workspace_id/);
  const tag = calls.find((c) => /UPDATE drive_files SET tag/.test(c.sql));
  assert.match(tag!.sql, /workspace_id = \$3/);
  assert.equal(tag!.params[2], 'ws-a');
});
