import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { setPool, WA_SECRET } from '@cybercontrol/backend-core';
import router from './routes.js';

// The worker's outbox retries a file with the same name until the hub has it. These tests run the
// real route with a fake pool; nothing reaches Google (every case returns before the Drive upload).
const calls: string[] = [];
let releaseSlow: () => void = () => {};
const slowGate = new Promise<void>((r) => { releaseSlow = r; });
let slowStarted: () => void = () => {};
const slowSeen = new Promise<void>((r) => { slowStarted = r; });

setPool({
  async query(sql: string, params: any[] = []) {
    calls.push(sql);
    if (/FROM workspace_secrets/.test(sql)) return { rows: [{ key: 'drive_refresh_token', value: 'fake' }] };
    if (/FROM drive_files WHERE workspace_id=\$1 AND customer_id=\$2 AND file_name=\$3/.test(sql)) {
      if (params[2] === 'slow.pdf') { slowStarted(); await slowGate; return { rows: [{ id: 'drv-slow' }] }; }
      return { rows: params[2] === 'seen.pdf' ? [{ id: 'drv-1' }] : [] };
    }
    return { rows: [] };
  },
} as any);

let base = '';
const server = express().use('/api/worker', router).listen(0);
test.before(async () => {
  await new Promise<void>((r) => server.once('listening', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/worker/upload`;
});
test.after(() => server.close());

function send(fileName: string) {
  const form = new FormData();
  form.append('workspaceId', 'ws-a');
  form.append('phone', '917209372901');
  form.append('senderName', 'x');
  form.append('fileName', fileName);
  form.append('mimetype', 'application/pdf');
  form.append('file', new Blob([Buffer.from('%PDF-1.4 test')]), fileName);
  return fetch(base, { method: 'POST', headers: { 'x-worker-secret': WA_SECRET }, body: form })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
}

test('a name the customer already has is not stored again, however old it is', async () => {
  calls.length = 0;
  const r = await send('seen.pdf');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { fileUrl: null, fileId: 'drv-1', dedup: true });
  const dedup = calls.find((s) => /file_name=\$3/.test(s))!;
  assert.doesNotMatch(dedup, /interval/, 'no 60-second window any more');
  assert.ok(!calls.some((s) => /INSERT INTO drive_files/.test(s)));
});

test('a retry while the first copy is still in progress is told to come back', async () => {
  const first = send('slow.pdf');
  await slowSeen;
  const second = await send('slow.pdf');
  assert.equal(second.status, 503);
  releaseSlow();
  assert.equal((await first).status, 200);
  // Once the first request finished, the same name is accepted again (and dedups).
  const third = await send('slow.pdf');
  assert.equal(third.status, 200);
  assert.equal(third.body.dedup, true);
});
