import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSender, waNumber, MAX_FILE_BYTES, safeDetail } from './send.js';

// The sender behind the Hub tools hub_send_whatsapp / hub_send_file, against a fake
// whatsapp-service: numbers, the answers, the timeout and the duplicate guard. Made-up numbers.
const WS = 'ws-1';
const calls: Array<{ path: string; body: any }> = [];
let reply: { status: number; body: any; delayMs?: number } = { status: 200, body: { ok: true } };
let base = '';
let server: http.Server;
before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      calls.push({ path: String(req.url), body: JSON.parse(raw || '{}') });
      const send = () => { res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply.body)); };
      if (reply.delayMs) setTimeout(send, reply.delayMs); else send();
    });
  });
  server.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections?.(); server.close(); });
const reset = () => { calls.length = 0; reply = { status: 200, body: { ok: true } }; };

test('waNumber: 10 digits get 91 for the Hub; exact refuses them (no country guessing)', () => {
  assert.equal(waNumber('90000 00001'), '919000000001');
  assert.equal(waNumber('9000000001', { exact: true }), null);
  assert.equal(waNumber('919000000001', { exact: true }), '919000000001');
  assert.equal(waNumber('12345'), null);
  assert.equal(waNumber('1234567890123456'), null, 'a WhatsApp LID is not a number');
});

test('sendText: posts the number and text to the workspace instance; answers mapped', async () => {
  reset();
  const s = createSender(async () => base, { exact: true });
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Hello'), { ok: true });
  assert.deepEqual(calls[0], { path: `/sessions/${WS}/send`, body: { phone: '919000000001', message: 'Hello' } });
  reply = { status: 400, body: { error: 'Session not connected' } };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Hello 2'), { ok: false, code: 'not_connected' });
  reply = { status: 500, body: { error: 'boom' } };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Hello 3'), { ok: false, code: 'send_failed' });
  assert.deepEqual(await s.sendText(WS, '9000000001', 'Hello'), { ok: false, code: 'invalid_arguments' }, 'exact: no 91 added');
  assert.deepEqual(await s.sendText(WS, '919000000001', ' '), { ok: false, code: 'invalid_arguments' });
});

test('a send that times out is send_unknown, and the same text again is refused as duplicate', async () => {
  reset();
  let t = 0;
  const s = createSender(async () => base, { exact: true, guardDuplicates: true, timeoutMs: 50, now: () => t });
  reply = { status: 200, body: { ok: true }, delayMs: 300 };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Your form is ready'), { ok: false, code: 'send_unknown' });
  reply = { status: 200, body: { ok: true } };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Your form is ready'), { ok: false, code: 'duplicate' });
  assert.deepEqual(await s.sendText(WS, '919000000002', 'Your form is ready'), { ok: true }, 'another number is not a duplicate');
  assert.deepEqual(await s.sendText(WS, '919000000002', 'Your form is ready'), { ok: false, code: 'duplicate' }, 'after a send that went');
  t = 10 * 60_000;
  assert.deepEqual(await s.sendText(WS, '919000000001', 'Your form is ready'), { ok: true }, 'after 10 minutes');
});

test('a failed send does not block a retry; without the guard there is no duplicate check', async () => {
  reset();
  const s = createSender(async () => base, { guardDuplicates: true });
  reply = { status: 500, body: { error: 'boom' } };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'retry me'), { ok: false, code: 'send_failed' });
  reply = { status: 200, body: { ok: true } };
  assert.deepEqual(await s.sendText(WS, '919000000001', 'retry me'), { ok: true });
  const plain = createSender(async () => base);
  assert.deepEqual(await plain.sendText(WS, '919000000001', 'same'), { ok: true });
  assert.deepEqual(await plain.sendText(WS, '919000000001', 'same'), { ok: true });
});

test('sendFile: base64 body, caption, size limit before any request, duplicate guard', async () => {
  reset();
  const s = createSender(async () => base, { exact: true, guardDuplicates: true });
  const file = { buffer: Buffer.from('%PDF-1.4 test'), fileName: 'receipt.pdf', mimeType: 'application/pdf', caption: 'Receipt' };
  assert.deepEqual(await s.sendFile(WS, '919000000001', file), { ok: true });
  assert.equal(calls[0].path, `/sessions/${WS}/send-file`);
  assert.equal(Buffer.from(calls[0].body.dataBase64, 'base64').toString(), '%PDF-1.4 test');
  assert.equal(calls[0].body.caption, 'Receipt');
  assert.deepEqual(await s.sendFile(WS, '919000000001', file), { ok: false, code: 'duplicate' });
  calls.length = 0;
  assert.deepEqual(await s.sendFile(WS, '919000000001', { ...file, buffer: Buffer.alloc(MAX_FILE_BYTES + 1) }), { ok: false, code: 'too_large' });
  assert.equal(calls.length, 0);
});

test('a failed send is logged with the instance, the HTTP status and the masked reason, never the text', async () => {
  reset();
  const logs: string[] = [];
  const warn = console.warn;
  console.warn = (...a: any[]) => { logs.push(a.join(' ')); };
  try {
    reply = { status: 500, body: { error: 'not-acceptable for 919000000001@s.whatsapp.net (status 406)' } };
    const s = createSender(async () => base, { exact: true });
    assert.deepEqual(await s.sendText(WS, '919000000001', 'secret words'), { ok: false, code: 'send_failed' });
  } finally { console.warn = warn; }
  const host = new URL(base).host;
  assert.deepEqual(logs, [`[WhatsApp] send to ***0001 via ${host} not sent: send_failed (HTTP 500: not-acceptable for ***0001@s.whatsapp.net (status 406))`]);
  assert.equal(safeDetail('a 9000000001 b'), 'a ***0001 b');
});

test('"Not on WhatsApp" from the service is not_on_whatsapp', async () => {
  reset();
  const warn = console.warn;
  console.warn = () => {};
  try {
    reply = { status: 400, body: { error: 'Not on WhatsApp' } };
    assert.deepEqual(await createSender(async () => base, { exact: true }).sendText(WS, '919000000001', 'hi'), { ok: false, code: 'not_on_whatsapp' });
  } finally { console.warn = warn; }
});
