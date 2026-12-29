import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

// hub_make_print_doc: one customer's files only, the gate, options, filing to the person, the
// saved file's provenance, and the audit row. Composition is faked here (print-doc.test.ts).
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const A = 'drivefile_aaaaaaaaaa';
const B = 'drivefile_bbbbbbbbbb';
const C = 'drivefile_cccccccccc'; // another phone
const D = 'drivefile_dddddddddd'; // same phone, unsorted

const E = 'drivefile_eeeeeeeeee'; // same phone and person, only a time pin
const files: Record<string, { customer_id: string; person_id: string | null; person_source?: string | null }> = {
  [A]: { customer_id: '919000000001', person_id: P1, person_source: 'operator' },
  [B]: { customer_id: '919000000001', person_id: P1, person_source: 'name' },
  [E]: { customer_id: '919000000001', person_id: P1, person_source: 'nearby' },
  [C]: { customer_id: '919000000002', person_id: null },
  [D]: { customer_id: '919000000001', person_id: null },
};
let writesEnabled = true;
let grantCategories: string[] = ['file_changes'];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  if (/SELECT id, customer_id, person_id, person_source FROM drive_files/.test(sql)) {
    assert.equal(params[0], WS);
    return { rows: (params[1] as string[]).filter((id) => files[id]).map((id) => ({ id, ...files[id] })) };
  }
  throw new Error('unexpected SQL: ' + sql);
}

const made: any[][] = [];
const saved: any[] = [];
let makeAnswer: any = null;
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
      makePrintDoc: async (ws, fileIds, opts) => { made.push([ws, fileIds, opts]); return makeAnswer ?? { ok: true, pdf: Buffer.from('%PDF-1.7'), pages: fileIds.length }; },
      saveGeneratedFile: async (ws, file) => { saved.push({ ws, ...file, buffer: file.buffer.toString() }); return { fileId: 'drivefile_newprintdoc' }; },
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
let session = 'pd-0';
const reset = () => { made.length = 0; saved.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; makeAnswer = null; session = `pd-${++sessionN}`; };
async function call(args: any) {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name: 'hub_make_print_doc', arguments: args }),
  });
  const body: any = await r.json();
  return body.isError ? JSON.parse(body.content[0].text) : body.structuredContent;
}
const lastDetails = () => { const row = [...audits].reverse().find((a) => a[4] === 'hub_make_print_doc'); return row?.[8] ? JSON.parse(row[8]) : null; };

test('a card sheet of one person: saved as printdoc for that phone, filed to them, audited', async () => {
  reset();
  const d = await call({ fileIds: [A, B, A], layout: 'cards', clean: true });
  assert.match(d.link, /\/app\/files\?file=drivefile_newprintdoc$/, 'the new file\'s Hub link');
  delete d.link;
  assert.deepEqual(d, { fileId: 'drivefile_newprintdoc', pages: 3, personId: P1, paper: 'a4', layout: 'cards', clean: true });
  assert.deepEqual(made, [[WS, [A, B, A], { paper: 'a4', layout: 'cards', clean: true }]], 'order and copies kept');
  const s = saved[0];
  assert.equal(s.ws, WS);
  assert.equal(s.phone, '919000000001');
  assert.equal(s.personId, P1);
  assert.equal(s.personSource, 'operator', 'firm inputs (operator and name): a firm filing');
  assert.equal(s.source, 'printdoc');
  assert.equal(s.mimeType, 'application/pdf');
  assert.match(s.fileName, /^919000000001_\d{4}-\d{2}-\d{2}_printdoc\.pdf$/);
  assert.deepEqual(s.metadata, { fileIds: [A, B, A], paper: 'a4', layout: 'cards', clean: true, pages: 3, by: 'ai' });
  assert.deepEqual(lastDetails(), { fileIds: [A, B, A], paper: 'a4', layout: 'cards', clean: true, newFileId: 'drivefile_newprintdoc', pages: 3 });
});

test('an input only pinned to the person by time: the sheet stays Unsorted (a pin is not made firm)', async () => {
  reset();
  const d = await call({ fileIds: [A, E] });
  assert.equal(d.personId, null);
  assert.equal(saved[0].personId, null);
  assert.equal(saved[0].personSource, undefined);
});

test('files of two people on one phone: saved for the phone, not filed to a person', async () => {
  reset();
  const d = await call({ fileIds: [A, D], paper: '4x6' });
  assert.equal(d.personId, null);
  assert.equal(saved[0].personId, null);
  assert.equal(saved[0].phone, '919000000001');
});

test('refused: another phone, unknown file, cards on 4x6, bad options, too many files', async () => {
  reset();
  assert.deepEqual(await call({ fileIds: [A, C] }), { error: 'mixed_phones' }, 'never mixes two customers');
  assert.deepEqual(await call({ fileIds: [A, 'drivefile_zzzzzzzzzz'] }), { error: 'file_not_found' });
  assert.deepEqual(await call({ fileIds: [A], layout: 'cards', paper: '4x6' }), { error: 'cards_need_a4' });
  assert.deepEqual(await call({ fileIds: [A], paper: 'a3' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call({ fileIds: [A], clean: 'yes' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call({ fileIds: Array(11).fill(A) }), { error: 'invalid_arguments' });
  assert.deepEqual(await call({ fileIds: [] }), { error: 'invalid_arguments' });
  assert.equal(made.length + saved.length, 0);
});

test('a composition failure is passed through and nothing is saved', async () => {
  reset();
  makeAnswer = { ok: false, code: 'too_many_pages' };
  assert.deepEqual(await call({ fileIds: [A] }), { error: 'too_many_pages' });
  assert.equal(saved.length, 0);
});

test('without the writes switch or file_changes nothing is made', async () => {
  for (const [setup, code] of [[() => { writesEnabled = false; }, 'writes_disabled'], [() => { grantCategories = []; }, 'changes_grant_required']] as const) {
    reset();
    setup();
    assert.deepEqual(await call({ fileIds: [A] }), { error: code });
    assert.equal(made.length + saved.length, 0);
    assert.deepEqual(lastDetails(), { fileIds: [A], paper: 'a4', layout: 'fit', clean: false }, 'what was asked is recorded');
  }
});
