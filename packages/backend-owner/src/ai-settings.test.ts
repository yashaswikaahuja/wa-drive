import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';

// The owner gate reads OWNER_KEY when backend-core loads, so set it before importing the router.
process.env.OWNER_KEY = 'owner-test-key';
const { default: router } = await import('./routes.js');

const calls: Array<{ sql: string; params?: any[] }> = [];
const fakePool = { async query(sql: string, params?: any[]) { calls.push({ sql, params }); return { rows: [] }; } };

async function patch(body: unknown) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.pool = fakePool; next(); });
  app.use('/owner', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  try {
    const { port } = server.address() as AddressInfo;
    const r = await fetch(`http://127.0.0.1:${port}/owner/ai-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': 'owner-test-key' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  } finally {
    server.close();
  }
}

test('values travel as a parameter, never as SQL text', async () => {
  calls.length = 0;
  const evil = `x"'::jsonb); DROP TABLE workspaces; --`;
  const r = await patch({ textModel: evil, openrouterKey: 'sk-or-new', extractionProvider: 'mistral' });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].sql, /DROP TABLE|sk-or-new|mistral/);
  assert.match(calls[0].sql, /\$1::jsonb/);
  assert.deepEqual(JSON.parse(calls[0].params![0]), { extractionProvider: 'mistral', textModel: evil, openrouterKey: 'sk-or-new' });
});

test('masked keys mean unchanged, and the text key keeps its compat alias', async () => {
  calls.length = 0;
  await patch({ mistralKey: '••••••abcd1234', llmKey: 'gsk_new' });
  assert.deepEqual(JSON.parse(calls[0].params![0]), { llmKey: 'gsk_new', groqKey: 'gsk_new' });
});

test('nothing to save runs no query; non-string values are ignored', async () => {
  calls.length = 0;
  const r = await patch({ mistralKey: '••••1234', textModel: { $ne: 1 }, openrouterKey: 42 });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 0);
});
