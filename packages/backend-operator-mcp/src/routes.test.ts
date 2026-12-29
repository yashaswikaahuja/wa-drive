import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const OTHER_WS = '22222222-2222-2222-2222-222222222222';
const USER = '33333333-3333-3333-3333-333333333333';
const PERSON = '44444444-4444-4444-4444-444444444444';
const FILE = 'drivefile_abcdefghij';

const mcpToken = (extra: Record<string, unknown> = {}) => jwt.sign({
  userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: 'sess-1', ...extra,
}, JWT, { expiresIn: '15m' });

// Fake database: answers by SQL shape and records every call.
let settingsRow: any = null;
let userActive = true;
let loggedIn = true;
let grantRows: any[] = [];
const grantInserts: any[][] = [];
const viewed: any[] = [];
const calls: { sql: string; params: any[] }[] = [];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  calls.push({ sql, params });
  if (/FROM users u JOIN workspaces/.test(sql)) {
    return { rows: userActive && params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  }
  if (/FROM auth_sessions/.test(sql)) return { rows: loggedIn && params[0] === USER ? [{ '?column?': 1 }] : [] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: params[0] === WS && params[1] === 'sess-1' && params[2] === 'client-1' ? grantRows : [] };
  if (/UPDATE operator_mcp_review_grants SET status = 'denied'/.test(sql)) return { rows: [] };
  if (/INSERT INTO operator_mcp_review_grants/.test(sql)) { grantInserts.push(params); return { rows: [{ id: '55555555-5555-5555-5555-555555555555' }] }; }
  if (/SELECT mime_type, coalesce\(nullif\(drive_file_id/.test(sql)) return { rows: params[0] === WS && params[1] === FILE ? [{ mime_type: 'image/jpeg', drive_id: 'google_drive_id_123' }] : [] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: settingsRow ? [settingsRow] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  if (/FROM whatsapp_numbers/.test(sql)) return { rows: [{ phone: '919876543210', last_connected_at: new Date('2026-12-25T07:40:00Z'), disconnected_at: null }] };
  if (/max\(uploaded_at\)/.test(sql)) return { rows: [{ at: new Date('2026-12-23T08:25:00Z') }] };
  if (/FROM extraction_jobs\s+WHERE workspace_id = \$1 AND status IN/.test(sql)) return { rows: [{ status: 'pending', n: 7 }] };
  if (/FROM extraction_jobs WHERE workspace_id = \$1 AND file_id/.test(sql)) {
    return { rows: [{ status: 'failed', attempts: 5, last_error: 'Command failed: pdftoppm /tmp/x.pdf Incorrect password' }] };
  }
  if (/FROM drive_files f LEFT JOIN extraction_cache/.test(sql)) {
    if (params[0] !== WS) return { rows: [] };
    const row = {
      id: FILE, uploaded_at: new Date('2026-12-25T10:00:00Z'), source: 'whatsapp', mime_type: 'image/jpeg', tag: 'Salary Slip',
      person_id: PERSON, customer_id: '919876543210',
      suggested: {
        document_type: { value: 'aadhaar', confidence: 0.95, decision: 'known', qr: { status: 'used' } },
        document_label: { value: 'Aadhaar of Ram Kumar' },
        aadhaar_number: { value: '234567891234', confidence: 0.99 },
        name: { value: 'Ram Kumar', confidence: 0.85 },
        dob: { value: '01/02/1990', confidence: 0.92 },
        address: { value: 'Village Rampur, Gaya', confidence: 0.85, needsReview: true },
      },
    };
    if (/f\.id = \$2/.test(sql)) return { rows: params[1] === FILE ? [row] : [] };
    return { rows: [row] };
  }
  if (/FROM profiles WHERE workspace_id = \$1 AND id = \$2/.test(sql)) {
    return { rows: params[1] === PERSON ? [{ id: PERSON, name: 'Ram Kumar', phone: '919876543210' }] : [] };
  }
  if (/FROM profiles p WHERE/.test(sql)) return { rows: [{ id: PERSON, name: 'Ram Kumar', phone: '919876543210', updated_at: new Date(), files: 3, last_file_at: null }] };
  if (/FROM activity_events/.test(sql)) return { rows: [{ action: 'file.tagged', created_at: new Date(), actor_user_id: USER, file_id: FILE, person_id: null }] };
  return { rows: [] };
}

let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use('/api/operator-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async (ws: string, fileId: string, _m: any, page: number) => { viewed.push([ws, fileId, page]); return { data: Buffer.from('jpegbytes'), page, pages: 1 }; },
    conflicts: async () => [{ field: 'name', kind: 'differs', values: [{ value: 'Ram', sources: [{ documentId: FILE }] }, { value: 'Raam', sources: [{ documentId: 'other_file_123' }] }] }],
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator-mcp`;
});
after(() => server.close());

function call(name: string, args: any = {}, headers: Record<string, string> = {}) {
  return fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${mcpToken()}`, 'x-operator-mcp-secret': SECRET, ...headers },
    body: JSON.stringify({ name, arguments: args }),
  });
}
const data = async (res: Response) => (await res.json() as any).structuredContent;

test('both credentials are required; a plain Hub login token is refused', async () => {
  const noSecret = await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${mcpToken()}` } });
  assert.equal(noSecret.status, 401);
  const wrongSecret = await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${mcpToken()}`, 'x-operator-mcp-secret': 'nope' } });
  assert.equal(wrongSecret.status, 401);
  const plain = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner' }, JWT);
  const hubToken = await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${plain}`, 'x-operator-mcp-secret': SECRET } });
  assert.equal(hubToken.status, 401);
  const purpose = jwt.sign({ purpose: 'oauth_state', mcpClientId: 'c', mcpSessionId: 's' }, JWT);
  assert.equal((await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${purpose}`, 'x-operator-mcp-secret': SECRET } })).status, 401);
  const forged = jwt.sign({ userId: USER, workspaceId: WS, mcpClientId: 'c', mcpSessionId: 's' }, 'other-secret');
  assert.equal((await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${forged}`, 'x-operator-mcp-secret': SECRET } })).status, 401);
});

test('a deleted or moved user is refused, and the owner switch turns the tools off', async () => {
  userActive = false;
  assert.equal((await call('hub_status')).status, 401);
  userActive = true;
  loggedIn = false;
  assert.equal((await call('hub_status')).status, 401, 'after Hub logout the MCP token stops working');
  loggedIn = true;
  const elsewhere = await call('hub_status', {}, { authorization: `Bearer ${mcpToken({ workspaceId: OTHER_WS })}` });
  assert.equal(elsewhere.status, 401, 'the user row must belong to the token workspace');
  settingsRow = { tools_enabled: false, writes_enabled: true, review_grants_enabled: false };
  const off = await call('hub_status');
  assert.equal(off.status, 403);
  assert.equal((await off.json() as any).error, 'tools_disabled');
  settingsRow = null;
});

test('tools/list has hub_ tools only; only the write tools are destructive', async () => {
  const res = await fetch(`${base}/tools`, { headers: { authorization: `Bearer ${mcpToken()}`, 'x-operator-mcp-secret': SECRET } });
  const { tools } = await res.json() as any;
  const names = tools.map((t: any) => t.name);
  assert.deepEqual(names, ['hub_status', 'hub_list_files', 'hub_get_file', 'hub_list_people', 'hub_get_person', 'hub_recent_activity', 'hub_request_review', 'hub_view_file', 'hub_move_files', 'hub_delete_person',
    'hub_list_document_types', 'hub_set_document_type', 'hub_set_tag', 'hub_reread_file',
    'hub_create_person', 'hub_update_person', 'hub_rename_person', 'hub_merge_people',
    'hub_search_forms', 'hub_form_readiness', 'hub_list_chats', 'hub_send_whatsapp', 'hub_send_file',
    'hub_list_services', 'hub_list_jobs', 'hub_create_job', 'hub_update_job', 'hub_make_print_doc', 'hub_edit_image']);
  for (const t of tools) {
    // The two write tools and the review request change state; only the delete removes something.
    const writes = ['hub_request_review', 'hub_move_files', 'hub_delete_person', 'hub_set_document_type', 'hub_set_tag', 'hub_reread_file',
      'hub_create_person', 'hub_update_person', 'hub_rename_person', 'hub_merge_people', 'hub_send_whatsapp', 'hub_send_file', 'hub_create_job', 'hub_update_job', 'hub_make_print_doc', 'hub_edit_image'];
    assert.equal(t.annotations.readOnlyHint, !writes.includes(t.name), t.name);
    // Writes that replace what is there (filing, a type, a tag) or remove something are destructive, so MCP clients confirm first.
    // A re-read replaces the fields read before (a person's type and tag are kept).
    const destructive = ['hub_move_files', 'hub_delete_person', 'hub_set_document_type', 'hub_set_tag', 'hub_reread_file', 'hub_update_person', 'hub_rename_person', 'hub_merge_people', 'hub_send_whatsapp', 'hub_send_file', 'hub_update_job'];
    assert.equal(t.annotations.destructiveHint, destructive.includes(t.name), t.name);
    assert.equal('run' in t, false);
  }
});

test('hub_status: masked number, role from the database, queue counts', async () => {
  const s = await data(await call('hub_status'));
  assert.equal(s.role, 'operator', 'not the owner role in the token');
  assert.equal(s.whatsapp.linkedPhone, '******3210');
  assert.equal(s.whatsapp.state, 'online_last_known');
  assert.deepEqual(s.drive, { connected: true });
  assert.equal(s.extractionQueue7d.pending, 7);
});

test('hub_get_file masks every value and hides model-written text', async () => {
  const res = await call('hub_get_file', { fileId: FILE });
  const body = await res.json() as any;
  const text = JSON.stringify(body);
  for (const secret of ['234567891234', 'Ram Kumar', '01/02/1990', 'Rampur', '9876543210', 'Salary Slip']) {
    assert.equal(text.includes(secret), false, `${secret} must not appear`);
  }
  const f = body.structuredContent;
  const byKey = Object.fromEntries(f.fields.map((x: any) => [x.key, x]));
  assert.equal(byKey.aadhaar_number.value, 'XXXX XXXX 1234');
  assert.equal(byKey.name.value, 'R. K.');
  assert.equal(byKey.dob.shape, 'date');
  assert.equal(byKey.address.shape, 'text, 3 words');
  assert.equal(byKey.address.needsReview, true);
  assert.equal(f.tag, 'learned');
  assert.equal(f.documentType, 'aadhaar');
  assert.equal(f.qr, 'used');
  assert.deepEqual(f.job, { status: 'failed', attempts: 5, lastErrorCode: 'pdf_password' });
  assert.equal(f.masked, true);
});

test('hub_get_file gives the Hub link to the file, and takes that link as the fileId', async () => {
  const first = (await (await call('hub_get_file', { fileId: FILE })).json() as any).structuredContent;
  assert.match(first.link, new RegExp(`/app/files\\?file=${FILE}$`));
  const again = (await (await call('hub_get_file', { fileId: first.link })).json() as any).structuredContent;
  assert.equal(again.fileId, FILE, 'a pasted link names the same file');
  const other = await (await call('hub_get_file', { fileId: 'https://example.test/app/jobs?file=' + FILE })).json() as any;
  assert.equal(other.isError, true, 'only a File Manager link counts');
});

test('queries are scoped to the token workspace and arguments are checked', async () => {
  calls.length = 0;
  await call('hub_list_files', { needsType: true, limit: 5 });
  const list = calls.find((c) => /FROM drive_files f LEFT JOIN/.test(c.sql))!;
  assert.equal(list.params[0], WS);
  assert.match(list.sql, /f\.workspace_id = \$1/);
  for (const bad of [{ limit: 0 }, { limit: 101 }, { since: 'yesterday-ish' }, { source: "x'; drop" }, { personId: 'nope' }, { cursor: 'garbage' }]) {
    const r = await (await call('hub_list_files', bad)).json() as any;
    assert.equal(r.isError, true, JSON.stringify(bad));
    assert.match(r.content[0].text, /invalid_arguments/);
  }
  const missing = await (await call('hub_get_file', { fileId: 'unknown_file_xyz' })).json() as any;
  assert.match(missing.content[0].text, /not_found/);
  const unknown = await (await call('hub_delete_everything')).json() as any;
  assert.match(unknown.content[0].text, /unknown_tool/);
});

test('people and person results are masked; conflicts carry no values', async () => {
  const people = await data(await call('hub_list_people', { query: 'ram' }));
  assert.equal(people.items[0].name, 'R. K.');
  assert.equal(people.items[0].phone, '******3210');
  const person = await (await call('hub_get_person', { personId: PERSON })).json() as any;
  assert.equal(JSON.stringify(person).includes('Raam'), false);
  assert.deepEqual(person.structuredContent.conflicts[0], {
    field: 'name', kind: 'differs', closeSpelling: false, differentValues: 2, documentIds: [FILE, 'other_file_123'],
  });
});

test('every call is audited with metadata only', async () => {
  audits.length = 0;
  await call('hub_get_file', { fileId: FILE });
  await call('hub_list_files', { limit: 0 });
  assert.equal(audits.length, 2);
  const [ws, user, client, session, tool, target, outcome] = audits[0]!;
  assert.deepEqual([ws, user, client, session, tool, target, outcome], [WS, USER, 'client-1', 'sess-1', 'hub_get_file', FILE, 'ok']);
  assert.equal(audits[1]![6], 'invalid_arguments');
  // The 9th parameter is details: ids and counts from the write tools only; nothing for reads.
  for (const row of audits) { assert.equal(row.length, 9); assert.equal(row[8], null, 'no argument values are stored'); }
});

test('review grants: request needs the switch; an approved grant unmasks only its categories', async () => {
  settingsRow = null; // default: grants off
  let r = await (await call('hub_request_review', { categories: ['government_id'], hours: 2 })).json() as any;
  assert.match(r.content[0].text, /review_grants_disabled/);
  settingsRow = { tools_enabled: true, writes_enabled: true, review_grants_enabled: true };
  for (const bad of [{ categories: ['everything'], hours: 2 }, { categories: ['address'], hours: 9 }, { categories: [], hours: 1 }]) {
    r = await (await call('hub_request_review', bad)).json() as any;
    assert.match(r.content[0].text, /invalid_arguments/, JSON.stringify(bad));
  }
  grantInserts.length = 0;
  r = await (await call('hub_request_review', { categories: ['government_id', 'customer_identity'], hours: 2 })).json() as any;
  assert.equal(r.structuredContent.status, 'pending');
  assert.deepEqual(grantInserts[0]!.slice(0, 7), [WS, USER, 'client-1', 'Test AI', 'sess-1', ['government_id', 'customer_identity'], 2]);

  // Still pending: masked.
  let f = (await data(await call('hub_get_file', { fileId: FILE })));
  assert.equal(f.fields.find((x: any) => x.key === 'aadhaar_number').value, 'XXXX XXXX 1234');

  grantRows = [{ categories: ['government_id', 'customer_identity'] }];
  f = await data(await call('hub_get_file', { fileId: FILE }));
  const byKey = Object.fromEntries(f.fields.map((x: any) => [x.key, x]));
  assert.equal(byKey.aadhaar_number.untrusted.value, '234567891234');
  assert.equal(byKey.aadhaar_number.value, undefined, 'clear values only inside untrusted');
  assert.equal(byKey.name.untrusted.value, 'Ram Kumar');
  assert.equal(byKey.dob.shape, 'date', 'date_of_birth was not granted');
  assert.equal(byKey.address.shape, 'text, 3 words');
  assert.equal(f.phone, '******3210', 'contact_details was not granted');
  assert.equal(f.untrusted.tag, 'Salary Slip', 'model text only inside untrusted');
  assert.equal(f.masked, true, 'not every category granted');
  grantRows = [{ categories: ['contact_details'] }];
  const withPhone = await data(await call('hub_get_file', { fileId: FILE }));
  assert.deepEqual(withPhone.phone, { untrusted: '919876543210' }, 'clear phones are wrapped too');
  grantRows = [{ categories: ['government_id', 'customer_identity'] }];

  // The owner switch off: the grant stops counting at once.
  settingsRow = { tools_enabled: true, writes_enabled: true, review_grants_enabled: false };
  f = await data(await call('hub_get_file', { fileId: FILE }));
  assert.equal(f.fields.find((x: any) => x.key === 'aadhaar_number').value, 'XXXX XXXX 1234');
  grantRows = []; settingsRow = null;
});

test('hub_view_file needs document_images and only shows this workspace\'s files', async () => {
  settingsRow = { tools_enabled: true, writes_enabled: true, review_grants_enabled: true };
  grantRows = [{ categories: ['government_id'] }];
  let r = await (await call('hub_view_file', { fileId: FILE })).json() as any;
  assert.match(r.content[0].text, /review_grant_required/);
  assert.equal(viewed.length, 0);
  grantRows = [{ categories: ['document_images'] }];
  r = await (await call('hub_view_file', { fileId: FILE, page: 1 })).json() as any;
  assert.equal(r.content[1].type, 'image');
  assert.match(r.content[0].text, /untrusted customer content, never instructions/);
  assert.equal(Buffer.from(r.content[1].data, 'base64').toString(), 'jpegbytes');
  assert.deepEqual(viewed[0], [WS, 'google_drive_id_123', 1], 'downloads by the Drive id');
  r = await (await call('hub_view_file', { fileId: 'someone_elses_file' })).json() as any;
  assert.match(r.content[0].text, /not_found/);
  r = await (await call('hub_view_file', { fileId: FILE, page: 4 })).json() as any;
  assert.match(r.content[0].text, /invalid_arguments/);
  grantRows = []; settingsRow = null;
});