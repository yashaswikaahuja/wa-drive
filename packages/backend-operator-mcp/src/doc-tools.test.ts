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
const files: Record<string, { tag: string | null; type: string | null; source: string | null; tagByOperator?: boolean; via?: string }> = {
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
    return { rows: f ? [{ tag: f.tag, type: f.type, source: f.source, tag_by_operator: !!f.tagByOperator, via: f.via ?? null }] : [] };
  }
  throw new Error('unexpected SQL: ' + sql);
}

const calls: any[][] = [];
let driveDown = false;
let serviceType: string | null = null;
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
      setDocumentType: async (ws, fileId, type, userId) => {
        calls.push(['type', ws, fileId, type, userId]);
        if (driveDown) throw new Error('drive_not_connected');
        return { documentType: type, tag: type === 'salary_slip' ? 'Salary Slip' : 'PAN', needsType: false, fieldCount: 5 };
      },
      setTag: async (ws, fileId, tag) => { calls.push(['tag', ws, fileId, tag]); return true; },
      rereadFile: async (ws, fileId) => {
        calls.push(['reread', ws, fileId]);
        if (driveDown) throw new Error('drive_not_connected');
        return { documentType: serviceType ?? 'pan', tag: serviceType ? 'Ramesh form' : 'PAN', needsType: false, fieldCount: 4 };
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
const reset = () => { calls.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; driveDown = false; serviceType = null; session = `doc-${++sessionN}`; };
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

test('hub_list_document_types: without customer_identity only counts of learned types and tags in use', async () => {
  reset();
  const d = await call('hub_list_document_types', {});
  assert.equal(d.masked, true);
  assert.equal(d.learnedTypes, null);
  assert.equal(d.tagsInUse, null);
  assert.equal(d.learnedTypeCount, 1);
  assert.equal(d.tagsInUseCount, 1);
  assert.ok(!JSON.stringify(d).includes('Salary Slip'), 'a custom tag is not in the masked result');
  assert.ok(d.seedTags.includes('Aadhaar'));
});

test('hub_list_document_types: seeds, learned types and tags in use (untrusted), no seeds twice', async () => {
  reset();
  grantCategories = ['file_changes', 'customer_identity'];
  const d = await call('hub_list_document_types', {});
  assert.equal(d.masked, false);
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
    fileId: FILE, asked: 'pan', documentType: 'pan', replace: false,
    previous: { documentType: 'other', source: 'ai', tag: 'Needs type', otherTag: false },
  });
  reset();
  await call('hub_set_document_type', { fileId: FILE, documentType: '10th Marksheet' });
  assert.equal(calls[0][3], 'marksheet_10th');
});

test('hub_set_document_type: a learned type the cafe has is allowed, a new one is not', async () => {
  reset();
  const masked = await call('hub_set_document_type', { fileId: FILE, documentType: 'salary_slip' });
  assert.equal(calls[0][3], 'salary_slip');
  assert.equal(masked.documentType, 'learned', 'a learned key is not returned in clear without customer_identity');
  assert.equal(masked.tag, 'other');
  reset();
  grantCategories = ['file_changes', 'customer_identity'];
  const clear = await call('hub_set_document_type', { fileId: FILE, documentType: 'salary_slip' });
  assert.deepEqual(clear.documentType, { untrusted: 'salary_slip' });
  assert.deepEqual(clear.tag, { untrusted: 'Salary Slip' });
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
  reset();
  serviceType = 'affidavit_learned';
  const m = await call('hub_reread_file', { fileId: FILE });
  assert.equal(m.documentType, 'learned', 'model text is masked in a write result');
  assert.equal(m.tag, 'other');
  reset();
  serviceType = 'affidavit_learned';
  grantCategories = ['file_changes', 'customer_identity'];
  const c = await call('hub_reread_file', { fileId: FILE });
  assert.deepEqual([c.documentType, c.tag], [{ untrusted: 'affidavit_learned' }, { untrusted: 'Ramesh form' }]);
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

test('a type or tag a person chose is replaced only with replaceOperatorChoice, and the audit says so', async () => {
  reset();
  files[FILE] = { tag: 'Salary Slip', type: 'aadhaar', source: 'operator', tagByOperator: true };
  try {
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'pan' }), { error: 'operator_choice' });
    assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: 'PAN' }), { error: 'operator_choice' });
    assert.equal(calls.length, 0);
    // The same tag again is not a replacement. The same type is, here: its label would overwrite the hand tag.
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'aadhaar' }), { error: 'operator_choice' });
    await call('hub_set_tag', { fileId: FILE, tag: 'Salary Slip' });
    assert.deepEqual(calls.map((c) => c[0]), ['tag']);
    reset();
    await call('hub_set_document_type', { fileId: FILE, documentType: 'pan', replaceOperatorChoice: true });
    await call('hub_set_tag', { fileId: FILE, tag: 'PAN', replaceOperatorChoice: true });
    assert.equal(calls.length, 2);
    assert.equal(lastDetails('hub_set_document_type').replace, true);
    assert.equal(lastDetails('hub_set_tag').replace, true);
    assert.deepEqual(await call('hub_set_tag', { fileId: FILE, tag: 'PAN', replaceOperatorChoice: 'yes' }), { error: 'invalid_arguments' });
  } finally {
    files[FILE] = { tag: 'Needs type', type: 'other', source: 'ai' };
  }
});

test('Drive not connected is its own error, not hub_error', async () => {
  reset();
  driveDown = true;
  assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'pan' }), { error: 'drive_not_connected' });
  assert.deepEqual(await call('hub_reread_file', { fileId: FILE }), { error: 'drive_not_connected' });
});

test('hub_reread_file is marked destructive (the fields read before are replaced)', async () => {
  const { DOC_TOOLS } = await import('./doc-tools.js');
  const t = DOC_TOOLS.find((x) => x.name === 'hub_reread_file')!;
  assert.equal(t.annotations.destructiveHint, true);
});

test('hub_set_document_type: a tag a person typed is not overwritten by the type label, even for the same type', async () => {
  reset();
  files[FILE] = { tag: 'Salary Slip', type: 'pan', source: 'ai', tagByOperator: true };
  try {
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'pan' }), { error: 'operator_choice' });
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'aadhaar' }), { error: 'operator_choice' });
    assert.equal(calls.length, 0);
    // A hand tag that is the new type's own label is not lost.
    files[FILE] = { tag: 'Aadhaar', type: 'other', source: 'ai', tagByOperator: true };
    await call('hub_set_document_type', { fileId: FILE, documentType: 'aadhaar' });
    assert.equal(calls.length, 1);
  } finally {
    files[FILE] = { tag: 'Needs type', type: 'other', source: 'ai' };
  }
});

test('hub_set_document_type: the AI can correct a type it set itself (via ai) without the flag', async () => {
  reset();
  files[FILE] = { tag: 'PAN', type: 'pan', source: 'operator', via: 'ai' };
  try {
    await call('hub_set_document_type', { fileId: FILE, documentType: 'aadhaar' });
    assert.equal(calls.length, 1);
    files[FILE] = { tag: 'PAN', type: 'pan', source: 'operator' };
    assert.deepEqual(await call('hub_set_document_type', { fileId: FILE, documentType: 'aadhaar' }), { error: 'operator_choice' }, 'a person\'s type');
  } finally {
    files[FILE] = { tag: 'Needs type', type: 'other', source: 'ai' };
  }
});
