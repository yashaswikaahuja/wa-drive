import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

// WhatsApp tools: list chats (masked); send a text to a person or a known customer phone; send a
// file only to its own phone. The customer_messages gate (not file_changes), the message limits,
// and audit rows without the text.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const CUSTOMER = '919000000001';
const OTHER_CUSTOMER = '919000000002';
const FILE = 'drivefile_abcdefghij';

let writesEnabled = true;
let grantCategories: string[] = ['customer_messages'];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  assert.equal(params[0] === WS || params[1] === WS, true, 'scoped to the caller workspace');
  if (/GROUP BY f\.workspace_id, f\.customer_id/.test(sql)) return { rows: [{ phone: CUSTOMER, files: 3, unsorted: 1, last_file_at: new Date('2026-12-27T00:00:00Z'), people: 1, person_ids: [P1] }] };
  if (/UNION SELECT primary_contact_phone/.test(sql)) return { rows: (params[1] as string[]).includes(CUSTOMER) ? [{ p: CUSTOMER }] : [] };
  if (/SELECT primary_contact_phone AS phone FROM profiles/.test(sql)) return { rows: params[0] === P1 ? [{ phone: CUSTOMER }] : [] };
  if (/SELECT customer_id FROM drive_files/.test(sql)) return { rows: params[1] === FILE ? [{ customer_id: OTHER_CUSTOMER }] : [] };
  throw new Error('unexpected SQL: ' + sql);
}

const sent: any[][] = [];
let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use('/api/operator-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async () => { throw new Error('not used'); },
    conflicts: async () => [],
    services: {
      sendText: async (ws, phone, message) => { sent.push(['text', ws, phone, message]); return { ok: true }; },
      sendFile: async (ws, phone, file) => { sent.push(['file', ws, phone, file.fileName, file.caption]); return { ok: true }; },
      fileForSend: async (_ws, fileId) => (fileId === FILE ? { buffer: Buffer.from('pdf'), fileName: 'receipt.pdf', mimeType: 'application/pdf' } : null),
    },
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator-mcp`;
});
after(() => server.close());

let sessionN = 0;
let session = 'wa-0';
const reset = () => { sent.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['customer_messages']; session = `wa-${++sessionN}`; };
async function raw(name: string, args: any) {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  return fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name, arguments: args }),
  });
}
async function call(name: string, args: any) {
  const body: any = await (await raw(name, args)).json();
  return body.isError ? JSON.parse(body.content[0].text) : body.structuredContent;
}
const lastDetails = (tool: string) => { const row = [...audits].reverse().find((a) => a[4] === tool); return row?.[8] ? JSON.parse(row[8]) : null; };

test('hub_list_chats: phones masked, counts and person ids', async () => {
  reset();
  const d = await call('hub_list_chats', {});
  assert.equal(d.chats[0].phone, '******0001');
  assert.deepEqual(d.chats[0].personIds, [P1]);
  assert.equal(d.chats[0].unsorted, 1);
  assert.equal(d.masked, true);
});

test('hub_send_whatsapp: to a person, or to a known customer phone; the audit keeps no text', async () => {
  reset();
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: 'Please send your 10th marksheet.' }), { sent: true, to: '******0001' });
  assert.deepEqual(await call('hub_send_whatsapp', { phone: '9000000001', message: 'Done.' }), { sent: true, to: '******0001' });
  assert.deepEqual(sent, [['text', WS, CUSTOMER, 'Please send your 10th marksheet.'], ['text', WS, CUSTOMER, 'Done.']]);
  assert.deepEqual(lastDetails('hub_send_whatsapp'), { length: 5, personId: null, phoneLast4: '0001' });
  assert.equal(JSON.stringify(audits).includes('marksheet'), false);
});

test('hub_send_whatsapp: a number that is not a customer, both or neither target, empty text', async () => {
  reset();
  assert.deepEqual(await call('hub_send_whatsapp', { phone: '9123456789', message: 'hi' }), { error: 'not_a_customer' });
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, phone: '9000000001', message: 'hi' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call('hub_send_whatsapp', { message: 'hi' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: '  ' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call('hub_send_whatsapp', { personId: '99999999-9999-9999-9999-999999999999', message: 'hi' }), { error: 'person_not_found' });
  assert.equal(sent.length, 0);
});

test('hub_send_file: goes only to the phone the file belongs to', async () => {
  reset();
  assert.deepEqual(await call('hub_send_file', { fileId: FILE, caption: 'Your receipt' }), { sent: true, fileId: FILE, to: '******0002' });
  assert.deepEqual(sent, [['file', WS, OTHER_CUSTOMER, 'receipt.pdf', 'Your receipt']]);
  assert.equal('phone' in ((await import('./whatsapp-tools.js')).WHATSAPP_TOOLS[2].inputSchema.properties), false, 'no target argument at all');
  assert.deepEqual(await call('hub_send_file', { fileId: 'drivefile_zzzzzzzzzz' }), { error: 'not_found' });
});

test('messages need customer_messages: file_changes is not enough, and the switch must be on', async () => {
  reset();
  grantCategories = ['file_changes'];
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: 'hi' }), { error: 'messages_grant_required' });
  assert.deepEqual(await call('hub_send_file', { fileId: FILE }), { error: 'messages_grant_required' });
  reset();
  writesEnabled = false;
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: 'hi' }), { error: 'writes_disabled' });
  reset();
  grantCategories = ['customer_messages'];
  assert.deepEqual(await call('hub_move_files', { fileIds: [FILE], personId: null }), { error: 'changes_grant_required' }, 'and messages do not allow file changes');
  assert.equal(sent.length, 0);
});

test('at most 5 messages a minute per session', async () => {
  reset();
  for (let i = 0; i < 5; i++) assert.equal((await call('hub_send_whatsapp', { personId: P1, message: `m${i}` })).sent, true);
  const r = await raw('hub_send_whatsapp', { personId: P1, message: 'one more' });
  assert.equal(r.status, 429);
  assert.equal(sent.length, 5);
});
