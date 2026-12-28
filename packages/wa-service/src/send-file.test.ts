import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { registerRoutes, jsonExceptSendFile, safeSendError } from './routes.ts';

// POST /sessions/:id/send-file: images go as photos, other files as documents; a 1 MB body passes
// the app's JSON parser (which stays at 100 kB for every other route); the secret is required.
const SECRET = 'test-secret';
const sent: any[] = [];
const sessions = new Map<string, any>([
  ['ws1', { socket: { sendMessage: async (jid: string, content: any) => { sent.push({ jid, content }); } } }],
  ['wsbad', { socket: { sendMessage: async () => { const e: any = new Error('not-acceptable for 919000000001@s.whatsapp.net'); e.output = { statusCode: 406 }; throw e; } } }],
]);
let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use(jsonExceptSendFile());
  registerRoutes(app, { config: { SERVICE_SECRET: SECRET }, sessions, startSession: async () => {}, stopSession: async () => {} });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (path: string, body: unknown, secret = SECRET) => fetch(base + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-service-secret': secret },
  body: JSON.stringify(body),
});

test('an image is sent as a photo with its caption, to the phone digits', async () => {
  sent.length = 0;
  const r = await post('/sessions/ws1/send-file', { phone: '+91 90000 00001', mimeType: 'image/jpeg', fileName: 'a.jpg', dataBase64: Buffer.from('jpegbytes').toString('base64'), caption: 'Your photo' });
  assert.equal(r.status, 200);
  assert.equal(sent[0].jid, '919000000001@s.whatsapp.net');
  assert.equal(sent[0].content.image.toString(), 'jpegbytes');
  assert.equal(sent[0].content.caption, 'Your photo');
});

test('a 1 MB PDF passes the body limit and is sent as a document with its name', async () => {
  sent.length = 0;
  const pdf = Buffer.alloc(1024 * 1024, 1);
  const r = await post('/sessions/ws1/send-file', { phone: '919000000001', mimeType: 'application/pdf', fileName: 'form.pdf', dataBase64: pdf.toString('base64') });
  assert.equal(r.status, 200);
  assert.equal(sent[0].content.document.length, pdf.length);
  assert.equal(sent[0].content.fileName, 'form.pdf');
  assert.equal(sent[0].content.mimetype, 'application/pdf');
});

test('other routes keep the 100 kB JSON limit', async () => {
  const r = await post('/sessions/ws1/send', { phone: '919000000001', message: 'x'.repeat(200 * 1024) });
  assert.equal(r.status, 413);
});

test('refused: wrong secret, no session, empty file', async () => {
  assert.equal((await post('/sessions/ws1/send-file', { phone: '1', dataBase64: 'AA==' }, 'nope')).status, 401);
  assert.equal((await post('/sessions/ws2/send-file', { phone: '1', dataBase64: 'AA==' })).status, 400);
  assert.equal((await post('/sessions/ws1/send-file', { phone: '919000000001', dataBase64: '' })).status, 400);
});

test('a failed send says why, with the number masked, and logs it the same way', async () => {
  const logs: string[] = [];
  const warn = console.warn;
  console.warn = (...a: any[]) => { logs.push(a.join(' ')); };
  try {
    const r = await post('/sessions/wsbad/send', { phone: '919000000001', message: 'secret text' });
    assert.equal(r.status, 500);
    const body: any = await r.json();
    assert.equal(body.error, 'not-acceptable for ***0001@s.whatsapp.net (status 406)');
    await post('/sessions/nosuch/send', { phone: '919000000001', message: 'secret text' });
  } finally { console.warn = warn; }
  assert.deepEqual(logs, [
    '[WA:wsbad] send failed to ***0001@s.whatsapp.net: not-acceptable for ***0001@s.whatsapp.net (status 406)',
    '[WA:nosuch] send failed to ***0001@s.whatsapp.net: no session on this instance',
  ]);
  assert.equal(logs.join('').includes('secret text'), false);
  assert.equal(safeSendError(undefined), 'send failed');
});
