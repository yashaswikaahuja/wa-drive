import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';
import { toolDefinitions } from './tools.js';

// hub_move_files and hub_delete_person: the writes switch, argument checks, workspace scoping,
// error codes passed through, and the audit row. The work itself (backend-customers) is faked.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const PERSON = '44444444-4444-4444-4444-444444444444';
const FILE_A = 'drivefile_abcdefghij';
const FILE_B = 'drivefile_klmnopqrst';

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

const moves: any[][] = [];
const deletes: any[][] = [];
let moveAnswer: any = { ok: true, moved: 2, previous: [{ fileId: FILE_A, personId: null, personSource: 'name' }] };
let deleteAnswer: any = { ok: true };

let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use('/api/operator-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async () => { throw new Error('not used'); },
    conflicts: async () => [],
    moveFiles: async (ws, fileIds, personId) => { moves.push([ws, fileIds, personId]); return moveAnswer; },
    deletePerson: async (ws, personId) => { deletes.push([ws, personId]); return deleteAnswer; },
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator-mcp`;
});
after(() => server.close());

async function call(name: string, args: any, session = 'sess-1') {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name, arguments: args }),
  });
  const body: any = await r.json();
  if (r.status === 429) return { body, data: body };
  return { body, data: body.isError ? JSON.parse(body.content[0].text) : body.structuredContent };
}
let sessionN = 0;
/** A fresh MCP session per test, so the per-session write limit does not carry over. */
let session = 'sess-0';
const reset = () => {
  moves.length = 0; deletes.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes'];
  moveAnswer = { ok: true, moved: 2, previous: [{ fileId: FILE_A, personId: null, personSource: 'name' }] }; deleteAnswer = { ok: true };
  session = `sess-${++sessionN}`;
};
/** The details JSON of the latest audit row for a tool (the 9th insert parameter). */
const lastDetails = (tool: string) => { const row = [...audits].reverse().find((a) => a[4] === tool); return row?.[8] ? JSON.parse(row[8]) : null; };

test('both write tools are listed, delete marked destructive', () => {
  const defs = toolDefinitions() as any[];
  const move = defs.find((d) => d.name === 'hub_move_files');
  const del = defs.find((d) => d.name === 'hub_delete_person');
  assert.ok(move && del);
  assert.equal(move.annotations.readOnlyHint, false);
  assert.equal(move.annotations.destructiveHint, true, 'a move replaces the filing: clients should confirm');
  assert.equal(del.annotations.destructiveHint, true);
  assert.deepEqual(move.inputSchema.required, ['fileIds', 'personId']);
});

test("hub_move_files moves in the caller's workspace and records the audit row", async () => {
  reset();
  const r = await call('hub_move_files', { fileIds: [FILE_A, FILE_B, FILE_A], personId: PERSON }, session);
  assert.deepEqual(r.data, { moved: 2, personId: PERSON });
  assert.deepEqual(moves, [[WS, [FILE_A, FILE_B], PERSON]], 'deduplicated, own workspace');
  assert.ok(audits.some((a) => a.includes('hub_move_files') && a.includes('ok')));
});

test('hub_move_files to Unsorted needs an explicit null', async () => {
  reset();
  assert.deepEqual((await call('hub_move_files', { fileIds: [FILE_A], personId: null }, session)).data, { moved: 2, personId: null });
  assert.deepEqual(moves, [[WS, [FILE_A], null]]);
  reset();
  assert.equal((await call('hub_move_files', { fileIds: [FILE_A] }, session)).data.error, 'invalid_arguments', 'no personId: no default target');
  assert.equal(moves.length, 0);
});

test('hub_move_files refuses bad arguments before any work', async () => {
  reset();
  for (const args of [
    { fileIds: [], personId: PERSON },
    { fileIds: 'x', personId: PERSON },
    { fileIds: ['bad id!'], personId: PERSON },
    { fileIds: Array.from({ length: 51 }, (_, i) => `drivefile_${String(i).padStart(10, '0')}`), personId: PERSON },
    { fileIds: [FILE_A], personId: 'not-a-uuid' },
  ]) {
    assert.equal((await call('hub_move_files', args, session)).data.error, 'invalid_arguments', JSON.stringify(args).slice(0, 60));
  }
  assert.equal(moves.length, 0);
});

test('the move error codes come back as tool errors', async () => {
  for (const code of ['file_not_found', 'mixed_phones', 'no_phone', 'wrong_person', 'person_gone']) {
    reset();
    moveAnswer = { ok: false, code };
    const r = await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session);
    assert.equal(r.body.isError, true);
    assert.equal(r.data.error, code);
  }
});

test('hub_delete_person deletes an empty person and passes person_has_files through', async () => {
  reset();
  assert.deepEqual((await call('hub_delete_person', { personId: PERSON }, session)).data, { deleted: true, personId: PERSON });
  assert.deepEqual(deletes, [[WS, PERSON]]);
  reset();
  deleteAnswer = { ok: false, code: 'person_has_files', files: 3 };
  assert.equal((await call('hub_delete_person', { personId: PERSON }, session)).data.error, 'person_has_files');
  reset();
  assert.equal((await call('hub_delete_person', { personId: 'nope' }, session)).data.error, 'invalid_arguments');
  assert.equal(deletes.length, 0);
});

test('with the writes switch off neither tool does anything', async () => {
  reset();
  writesEnabled = false;
  assert.equal((await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session)).data.error, 'writes_disabled');
  assert.equal((await call('hub_delete_person', { personId: PERSON }, session)).data.error, 'writes_disabled');
  assert.equal(moves.length + deletes.length, 0);
});

test('no file_changes grant for this session: no write, refusal audited with what was asked', async () => {
  reset();
  grantCategories = ['customer_identity']; // a data grant does not allow changes
  const r = await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session);
  assert.equal(r.data.error, 'changes_grant_required');
  assert.equal((await call('hub_delete_person', { personId: PERSON }, session)).data.error, 'changes_grant_required');
  assert.equal(moves.length + deletes.length, 0);
  assert.deepEqual(lastDetails('hub_move_files'), { fileIds: [FILE_A], count: 1, toPersonId: PERSON });
});

test("the move's audit row has the file ids, count, target and each file's previous filing", async () => {
  reset();
  await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session);
  assert.deepEqual(lastDetails('hub_move_files'), {
    fileIds: [FILE_A], count: 1, toPersonId: PERSON,
    previous: [{ fileId: FILE_A, personId: null, personSource: 'name' }],
  });
  reset();
  deleteAnswer = { ok: false, code: 'person_has_files', files: 3 };
  await call('hub_delete_person', { personId: PERSON }, session);
  assert.deepEqual(lastDetails('hub_delete_person'), { personId: PERSON, files: 3 });
});

test('write tools have their own per-session limit: 10 a minute', async () => {
  reset();
  for (let i = 0; i < 10; i++) assert.equal((await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session)).data.moved, 2);
  const over = await call('hub_move_files', { fileIds: [FILE_A], personId: PERSON }, session);
  assert.equal(over.data.error, 'rate_limited');
  assert.equal(moves.length, 10);
});