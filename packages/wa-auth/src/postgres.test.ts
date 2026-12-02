import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveProto, runLocked, usePostgresAuthState } from './postgres.ts';

const fakeProto = { Message: { AppStateSyncKeyData: { fromObject: (v: unknown) => ({ decoded: v }) } } };

test('proto is found as a named export (ESM build in the image) or on the default export (CJS)', () => {
  assert.equal(resolveProto({ proto: fakeProto, default: function makeWASocket() {} }), fakeProto);
  assert.equal(resolveProto({ default: { proto: fakeProto } }), fakeProto);
  assert.equal(resolveProto({ default: function makeWASocket() {} }), undefined);
  assert.equal(resolveProto({ proto: {} }), undefined);
});

test('the installed baileys exposes proto.Message.AppStateSyncKeyData', async () => {
  assert.ok(resolveProto(await import('baileys')));
});

test('app-state sync keys load as proto objects; other keys stay plain', async () => {
  const rows: Record<string, unknown[]> = {
    'app-state-sync-key': [{ key_id: 'AAAA', value: { keyData: 'a2V5', fingerprint: { rawId: 1 }, timestamp: 1 } }],
    'pre-key': [{ key_id: '1', value: { public: 'x' } }],
  };
  const pool = {
    query: async (sql: string, params: unknown[]) =>
      sql.startsWith('SELECT creds') ? { rows: [] } : { rows: rows[String(params[1])] ?? [] },
  };
  const { state } = await usePostgresAuthState(pool as never, 'ws-test');
  const sync = (await state.keys.get('app-state-sync-key', ['AAAA'])).AAAA as { constructor: { name: string } };
  assert.equal(sync.constructor.name, 'AppStateSyncKeyData');
  assert.deepEqual((await state.keys.get('pre-key', ['1']))['1'], { public: 'x' });
});

test('signal key writes for one workspace cannot overlap', async () => {
  const order: string[] = [];
  let releaseFirst: () => void = () => undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const first = runLocked('ws', async () => {
    order.push('first-start');
    await firstGate;
    order.push('first-end');
  });
  const second = runLocked('ws', async () => {
    order.push('second');
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(order, ['first-start']);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first-start', 'first-end', 'second']);
});

test('auth store commits signal keys in one database transaction', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'postgres.ts'), 'utf8');
  assert.match(src, /BEGIN/);
  assert.match(src, /COMMIT/);
  assert.match(src, /runLocked\(workspaceId/);
  assert.doesNotMatch(src, /Promise\.all\(ops\)/);
});
