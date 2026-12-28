import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

// People tools: create, update values, rename, merge. The gate, argument checks, refusals passed
// through (with the other person's id for name_taken), and audit rows without names, phones or
// values. The Hub work (backend-customers) is faked; its SQL has DB tests there.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const P2 = '55555555-5555-5555-5555-555555555555';

let writesEnabled = true;
let grantCategories: string[] = ['file_changes'];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  return { rows: [] };
}

const calls: any[][] = [];
let answer: any = null;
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
      createPerson: async (...a) => { calls.push(['create', ...a]); return answer ?? { ok: true, id: P1 }; },
      setPersonFields: async (...a) => { calls.push(['fields', ...a]); return answer ?? { ok: true, id: a[1], saved: Object.keys(a[2] as object), previous: { dob: true } }; },
      renamePerson: async (...a) => { calls.push(['rename', ...a]); return answer ?? { ok: true, id: a[1], name: a[2] }; },
      mergePeople: async (...a) => {
        calls.push(['merge', ...a]);
        return answer ?? { ok: true, id: a[2], movedFiles: 2, previous: [{ fileId: 'f1', personSource: 'operator' }, { fileId: 'f2', personSource: null }], rekeyed: true, addedFields: ['dob'] };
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
let session = 'sess-0';
const reset = () => { calls.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; answer = null; session = `ppl-${++sessionN}`; };
async function call(name: string, args: any) {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name, arguments: args }),
  });
  const body: any = await r.json();
  return body.isError ? JSON.parse(body.content[0].text) : body.structuredContent;
}
const lastAudit = (tool: string) => [...audits].reverse().find((a) => a[4] === tool);
const lastDetails = (tool: string) => { const row = lastAudit(tool); return row?.[8] ? JSON.parse(row[8]) : null; };
/** No audit row may carry a name, phone or value the test passed in. */
const auditHasNo = (...secrets: string[]) => { const all = JSON.stringify(audits); for (const s of secrets) assert.equal(all.includes(s), false, `audit leaks ${s}`); };

test('hub_create_person: in the caller workspace as the caller; audit has the new id, no name or phone', async () => {
  reset();
  assert.deepEqual(await call('hub_create_person', { phone: '9000000001', name: 'Test Person', relationship: 'son' }), { personId: P1, created: true });
  assert.deepEqual(calls, [['create', WS, '9000000001', 'Test Person', 'son', USER]]);
  assert.deepEqual(lastDetails('hub_create_person'), { relationship: 'son', personId: P1 });
  auditHasNo('Test Person', '9000000001');
});

test('hub_create_person: name_taken comes back with the existing person id', async () => {
  reset();
  answer = { ok: false, code: 'name_taken', personId: P2 };
  assert.deepEqual(await call('hub_create_person', { phone: '9000000001', name: 'Test Person' }), { error: 'name_taken', personId: P2 });
  assert.equal(lastDetails('hub_create_person').existingPersonId, P2);
  reset();
  answer = { ok: false, code: 'invalid_relationship' };
  assert.deepEqual(await call('hub_create_person', { phone: '9000000001', name: 'Test Person', relationship: 'boss' }), { error: 'invalid_relationship' });
  assert.equal(lastDetails('hub_create_person').relationship, 'invalid', 'free text is not copied into the audit');
  answer = { ok: false, code: 'not_a_customer' };
  assert.deepEqual(await call('hub_create_person', { phone: '9000000099', name: 'Test Person' }), { error: 'not_a_customer' });
  auditHasNo('9000000099');
});

test('hub_update_person: values saved, null removes; audit keeps field names, not values', async () => {
  reset();
  const r = await call('hub_update_person', { personId: P1, fields: { father_name: 'Test Father', dob: null } });
  assert.deepEqual(r, { personId: P1, saved: ['father_name', 'dob'], hadValue: { dob: true } });
  assert.deepEqual(calls, [['fields', WS, P1, { father_name: 'Test Father', dob: null }, USER]]);
  assert.deepEqual(lastDetails('hub_update_person'), { personId: P1, fields: ['father_name', 'dob'], removed: ['dob'], previous: { dob: true } });
  auditHasNo('Test Father');
});

test('hub_update_person: a non-object or a bad person id is refused before any work; the value rules are backend-customers\' (invalid_fields)', async () => {
  reset();
  for (const fields of [[], 'x', null]) {
    assert.deepEqual(await call('hub_update_person', { personId: P1, fields }), { error: 'invalid_arguments' });
  }
  assert.deepEqual(await call('hub_update_person', { personId: 'nope', fields: { dob: 'x' } }), { error: 'invalid_arguments' });
  assert.equal(calls.length, 0);
  answer = { ok: false, code: 'invalid_fields' };
  assert.deepEqual(await call('hub_update_person', { personId: P1, fields: { 'Ramesh Kumar': 'x' } }), { error: 'invalid_fields' });
  assert.deepEqual(lastDetails('hub_update_person').fields, ['invalid'], 'a bad key (maybe a name) is not copied into the audit');
  auditHasNo('Ramesh Kumar');
});

test('hub_rename_person and hub_merge_people: done in the caller workspace; refusals passed through', async () => {
  reset();
  assert.deepEqual(await call('hub_rename_person', { personId: P1, name: 'Test New' }), { personId: P1, renamed: true });
  assert.deepEqual(await call('hub_merge_people', { personId: P1, intoPersonId: P2 }), { personId: P2, mergedPersonId: P1, movedFiles: 2 });
  assert.deepEqual(calls, [['rename', WS, P1, 'Test New', USER], ['merge', WS, P1, P2, USER]]);
  assert.deepEqual(lastDetails('hub_merge_people'), {
    personId: P1, intoPersonId: P2, movedFiles: 2,
    previous: [{ fileId: 'f1', personSource: 'operator' }, { fileId: 'f2', personSource: null }], rekeyed: true, addedFields: ['dob'],
  }, 'what an undo needs');
  auditHasNo('Test New');
  reset();
  answer = { ok: false, code: 'different_phones' };
  assert.deepEqual(await call('hub_merge_people', { personId: P1, intoPersonId: P2 }), { error: 'different_phones' });
  answer = { ok: false, code: 'name_taken', personId: P2 };
  assert.deepEqual(await call('hub_rename_person', { personId: P1, name: 'Test Taken' }), { error: 'name_taken', personId: P2 });
});

test('without the writes switch or the file_changes grant no people tool changes anything', async () => {
  for (const [setup, code] of [[() => { writesEnabled = false; }, 'writes_disabled'], [() => { grantCategories = []; }, 'changes_grant_required']] as const) {
    reset();
    setup();
    assert.deepEqual(await call('hub_create_person', { phone: '9000000001', name: 'Test Person' }), { error: code });
    assert.deepEqual(await call('hub_update_person', { personId: P1, fields: { dob: 'x' } }), { error: code });
    assert.deepEqual(await call('hub_rename_person', { personId: P1, name: 'Test New' }), { error: code });
    assert.deepEqual(await call('hub_merge_people', { personId: P1, intoPersonId: P2 }), { error: code });
    assert.equal(calls.length, 0);
    assert.deepEqual(lastDetails('hub_merge_people'), { personId: P1, intoPersonId: P2 }, 'what was asked is recorded');
  }
});
