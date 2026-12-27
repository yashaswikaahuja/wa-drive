import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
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
const P_NO_CHAT = '45454545-4545-4545-4545-454545454545';
const NO_CHAT = '919000000009'; // a person's phone with no WhatsApp files
const FILE_NO_CHAT = 'drivefile_nochat0000';
const FILE_BIG = 'drivefile_bigfile000';
let sendAnswer: any = { ok: true };
/** Numbers with WhatsApp files in this workspace (a chat). */
const CHATS = [CUSTOMER, OTHER_CUSTOMER];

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
  if (/coalesce\(source, 'whatsapp'\) = 'whatsapp' AND customer_id = ANY/.test(sql)) {
    const hit = CHATS.find((c) => (params[1] as string[]).includes(c));
    return { rows: hit ? [{ p: hit }] : [] };
  }
  if (/SELECT primary_contact_phone AS phone FROM profiles/.test(sql)) return { rows: params[0] === P1 ? [{ phone: '9000000001' }] : params[0] === P_NO_CHAT ? [{ phone: NO_CHAT }] : [] };
  if (/SELECT customer_id FROM drive_files/.test(sql)) {
    const own: Record<string, string> = { [FILE]: OTHER_CUSTOMER, [FILE_BIG]: OTHER_CUSTOMER, [FILE_NO_CHAT]: NO_CHAT };
    return { rows: own[params[1]] ? [{ customer_id: own[params[1]] }] : [] };
  }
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
      sendText: async (ws, phone, message) => { sent.push(['text', ws, phone, message]); return sendAnswer; },
      sendFile: async (ws, phone, file) => { sent.push(['file', ws, phone, file.fileName, file.caption]); return sendAnswer; },
      fileForSend: async (_ws, fileId) => {
        if (fileId === FILE_BIG) throw new Error('too_large');
        return fileId === FILE || fileId === FILE_NO_CHAT ? { buffer: Buffer.from('pdf'), fileName: 'receipt.pdf', mimeType: 'application/pdf' } : null;
      },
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
const reset = () => { sent.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['customer_messages']; sendAnswer = { ok: true }; session = `wa-${++sessionN}`; };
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
  assert.deepEqual(sent, [['text', WS, CUSTOMER, 'Please send your 10th marksheet.'], ['text', WS, CUSTOMER, 'Done.']], 'to the chat number, from the stored 10-digit phone');
  const d = lastDetails('hub_send_whatsapp');
  assert.deepEqual(d, { length: 5, textSha256: createHash('sha256').update('Done.').digest('hex'), personId: null, phoneLast4: '0001' }, 'a hash of the text, not the text');
  assert.equal(JSON.stringify(audits).includes('marksheet'), false);
});

test('hub_send_whatsapp: a number that is not a customer, both or neither target, empty text', async () => {
  reset();
  assert.deepEqual(await call('hub_send_whatsapp', { phone: '9123456789', message: 'hi' }), { error: 'no_whatsapp_chat' });
  // A person (maybe made by hub_create_person) on a phone that never wrote on WhatsApp: no send.
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P_NO_CHAT, message: 'hi' }), { error: 'no_whatsapp_chat' });
  assert.deepEqual(await call('hub_send_whatsapp', { phone: NO_CHAT, message: 'hi' }), { error: 'no_whatsapp_chat' });
  reset(); // a new session: refused calls count against the 5-a-minute limit too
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
  assert.deepEqual(await call('hub_send_file', { fileId: FILE_NO_CHAT }), { error: 'no_whatsapp_chat' });
  assert.deepEqual(await call('hub_send_file', { fileId: FILE_BIG }), { error: 'too_large' });
  assert.equal(sent.length, 1);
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

test('hub_list_chats with contact_details: the number in clear, as untrusted', async () => {
  reset();
  grantCategories = ['customer_messages', 'contact_details'];
  const d = await call('hub_list_chats', {});
  assert.deepEqual(d.chats[0].phone, { untrusted: CUSTOMER });
});

test('a failed or unknown send is audited with its code; the text is not', async () => {
  reset();
  sendAnswer = { ok: false, code: 'send_unknown' };
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: 'Secret text 1' }), { error: 'send_unknown' });
  const row = [...audits].reverse().find((a) => a[4] === 'hub_send_whatsapp');
  assert.ok(row?.includes('send_unknown'));
  assert.equal(JSON.stringify(audits).includes('Secret text'), false);
  sendAnswer = { ok: false, code: 'duplicate' };
  assert.deepEqual(await call('hub_send_whatsapp', { personId: P1, message: 'Secret text 1' }), { error: 'duplicate' });
});

test('at most 10 messages an hour to one customer, across sessions', async () => {
  reset();
  // A fresh number for this test: OTHER_CUSTOMER through its file.
  let n = 0;
  for (let i = 0; i < 4; i++) {
    session = `wa-r-${i}`;
    for (let j = 0; j < 3 && n < 12; j++, n++) {
      const out = await call('hub_send_file', { fileId: FILE, caption: `c${n}` });
      if (n < 10 - 1) assert.equal(out.sent, true, `send ${n}`);
    }
  }
  assert.deepEqual(await call('hub_send_file', { fileId: FILE, caption: 'one more' }), { error: 'recipient_limit' });
});
