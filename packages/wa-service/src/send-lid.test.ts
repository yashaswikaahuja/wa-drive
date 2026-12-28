import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { registerRoutes, jsonExceptSendFile } from './routes.ts';

// The send routes use the injected sendJid (createApp: LID-aware), and a number with no WhatsApp
// account answers 400 "Not on WhatsApp". Made-up numbers.
const SECRET = 'test-secret';
const sent: any[] = [];
const sessions = new Map<string, any>([['ws1', { socket: { sendMessage: async (jid: string, content: any) => { sent.push({ jid, content }); } } }]]);
let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use(jsonExceptSendFile());
  const sendJid = async (_ws: string, _s: unknown, phone: string) => {
    if (phone === '919000000099') throw new Error('not_on_whatsapp');
    return { jid: '123456789012345@lid', via: 'lid-saved' };
  };
  registerRoutes(app, { config: { SERVICE_SECRET: SECRET }, sessions, startSession: async () => {}, stopSession: async () => {}, sendJid });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
const post = (path: string, body: unknown) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-service-secret': SECRET }, body: JSON.stringify(body),
});

test('text and file go to the JID the resolver gives (the LID)', async () => {
  assert.equal((await post('/sessions/ws1/send', { phone: '919000000001', message: 'hi' })).status, 200);
  assert.equal((await post('/sessions/ws1/send-file', { phone: '919000000001', mimeType: 'application/pdf', fileName: 'a.pdf', dataBase64: 'JVBERg==' })).status, 200);
  assert.deepEqual(sent.map((s) => s.jid), ['123456789012345@lid', '123456789012345@lid']);
});

test('a number with no WhatsApp account: 400 Not on WhatsApp, nothing sent', async () => {
  sent.length = 0;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const r = await post('/sessions/ws1/send', { phone: '919000000099', message: 'hi' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'Not on WhatsApp' });
  } finally { console.warn = warn; }
  assert.equal(sent.length, 0);
});
