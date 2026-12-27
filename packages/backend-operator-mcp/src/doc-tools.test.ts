import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

// Document tools: list types and tags, set a type, set a tag, read again. The gate (writes
// switch + file_changes), "no new types or tags", workspace scoping, and the audit row. The
// Hub work (backend-documents / backend-drive) is faked.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const FILE = 'drivefile_abcdefghij';
const OTHER = 'drivefile_zzzzzzzzzz';

let writesEnabled = true;
let grantCategories: string[] = ['file_changes'];
const audits: any[][] = [];
// This workspace: FILE tagged "Needs type" with an AI type; a learned type and an own tag in use.
const files: Record<string, { tag: string | null; type: string | null; source: string | null }> = {
  [FILE]: { tag: 'Needs type', type: 'other', source: 'ai' },
};
const learned = [{ t: 'salary_slip', n: 3 }, { t: 'aadhaar', n: 9 }, { t: 'Bad Key!', n: 1 }];
const tags = [{ t: 'Salary Slip', n: 3 }, { t: 'Aadhaar', n: 9 }];

async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  assert.equal(params[0], WS, 'every document query is scoped to the caller workspace');
  if (/GROUP BY 1/.test(sql) && /extraction_cache/.test(sql)) return { rows: learned };
  if (/GROUP BY 1/.test(sql) && /drive_files/.test(sql)) return { rows: tags };
  if (/SELECT 1 FROM extraction_cache/.test(sql)) return { rows: learned.some((l) => l.t === params[1]) ? [{}] : [] };
  if (/SELECT 1 FROM drive_files WHERE workspace_id = \$1 AND tag = \$2/.test(sql)) return { rows: tags.some((x) => x.t === params[1]) ? [{}] : [] };
  if (/SELECT f\.tag, c\.suggested/.test(sql)) {
    const f = files[params[1]];
    return { rows: f ? [{ tag: f.tag, type: f.type, source: f.source }] : [] };
  }
  throw new Error('unexpected SQL: ' + sql);
}

const calls: any[][] = [];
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
      setDocumentType: async (ws, fileId, type, userId) => { calls.push(['type', ws, fileId, type, userId]); return { documentType: type, tag: 'PAN', needsType: false, fieldCount: 5 }; },
      setTag: async (ws, fileId, tag) => { calls.push(['tag', ws, fileId, tag]); return true; },
      rereadFile: async (ws, fileId) => { calls.push(['reread', ws, fileId]); return { documentType: 'pan', tag: 'PAN', needsType: false, fieldCount: 4 }; },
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
const reset = () => { calls.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; session = `doc-${++sessionN}`; };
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

test('hub_list_document_types: seeds, learned types and tags in use (untrusted), no seeds twice', async () => {
  reset();
  const d = await call('hub_list_document_types', {});
  assert.ok(d.seedTypes.some((s: any) => s.type === 'aadhaar' && s.label === 'Aadhaar'));
  assert.deepEqual(d.learnedTypes, [{ type: { untrusted: 'salary_slip' }, files: 3 }], 'seed and malformed keys dropped');
  assert.ok(d.seedTags.includes('Needs type'));
  assert.deepEqual(d.tagsInUse, [{ tag: { untrusted: 'Salary Slip' }, files: 3 }]);
});

test('hub_set_document_type: seed key or label, as the operator, with the previous type audited', async () => {
  reset();
  assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'PAN' }), { fileId: FILE, documentType: 'pan', tag: 'PAN', needsType: false, fieldCount: 5 });
  assert.deepEqual(calls, [['type', WS, FILE, 'pan', USER]], 'own workspace, the calling user as the operator');
  assert.deepEqual(lastDetails('hub_set_document_type'), {
    fileId: FILE, asked: 'pan', documentType: 'pan',
    previous: { documentType: 'other', source: 'ai', tag: 'Needs type', otherTag: false },
  });
  reset();
  await call('hub_set_document_type', { fileId: FILE, documentType: '10th Marksheet' });
  assert.equal(calls[0][3], 'marksheet_10th');
});

test('hub_set_document_type: a learned type the cafe has is allowed, a new one is not', async () => {
  reset();
  assert.equal((await call('hub_set_document_type', { fileId: FILE, documentType: 'salary_slip' })).documentType, 'salary_slip');
  reset();
  assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'pay_slip' }), { error: 'unknown_document_type' });
  assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: '!!!' }), { error: 'unknown_document_type' });
  assert.equal(calls.length, 0);
});

test('hub_set_tag: seed tags and tags in use only; the audit keeps no free text', async () => {
  reset();
  assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: ' Aadhaar ' }), { fileId: FILE, tagged: true });
  assert.deepEqual(calls, [['tag', WS, FILE, 'Aadhaar']], 'trimmed');
  assert.equal(lastDetails('hub_set_tag').tag, 'Aadhaar');
  reset();
  await call('hub_set_tag', { fileId: FILE, tag: 'Salary Slip' });
  assert.equal(calls.length, 1);
  const d = lastDetails('hub_set_tag');
  assert.equal(d.tag, null, 'a non-seed tag is not copied into the audit');
  assert.equal(d.otherTag, true);
  reset();
  assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: 'Pay Slip' }), { error: 'unknown_tag' });
  assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: '' }), { error: 'invalid_arguments' });
  assert.equal(calls.length, 0);
});

test('hub_reread_file: reads again and says whether an operator type was kept', async () => {
  reset();
  const d = await call('hub_reread_file', { fileId: FILE });
  assert.equal(d.keptOperatorType, false);
  assert.equal(d.documentType, 'pan');
  files[FILE].source = 'operator';
  reset();
  assert.equal((await call('hub_reread_file', { fileId: FILE })).keptOperatorType, true);
  files[FILE].source = 'ai';
});

test('a file that is not in this workspace is not_found, and nothing runs', async () => {
  reset();
  assert.deepEqual(await call('hub_set_document_type', { fileId: OTHER, documentType: 'pan' }), { error: 'not_found' });
  assert.deepEqual(await call('hub_set_tag', { fileId: OTHER, tag: 'PAN' }), { error: 'not_found' });
  assert.deepEqual(await call('hub_reread_file', { fileId: OTHER }), { error: 'not_found' });
  assert.equal(calls.length, 0);
});

test('without the writes switch or the file_changes grant nothing changes, and the refusal is audited', async () => {
  for (const [setup, code] of [[() => { writesEnabled = false; }, 'writes_disabled'], [() => { grantCategories = []; }, 'changes_grant_required']] as const) {
    reset();
    setup();
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'pan' }), { error: code });
    assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: 'PAN' }), { error: code });
    assert.deepEqual(await call('hub_reread_file', { fileId: FILE }), { error: code });
    assert.equal(calls.length, 0);
    assert.ok(lastAudit('hub_set_tag')?.includes(code));
    assert.equal(lastDetails('hub_set_document_type').fileId, FILE, 'what was asked is recorded');
  }
});

test('bad arguments are refused before any work', async () => {
  reset();
  assert.deepEqual(await call('hub_set_document_type', { fileId: 'x', documentType: 'pan' }), { error: 'invalid_arguments' });
  assert.deepEqual(await call('hub_set_document_type', { fileId: FILE }), { error: 'invalid_arguments' });
  assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: 'x'.repeat(200) }), { error: 'invalid_arguments' });
  assert.equal(calls.length, 0);
});

test('the document writes share the 10-a-minute write limit', async () => {
  reset();
  for (let i = 0; i < 10; i++) await call('hub_set_tag', { fileId: FILE, tag: 'PAN' });
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name: 'hub_reread_file', arguments: { fileId: FILE } }),
  });
  assert.equal(r.status, 429);
});
