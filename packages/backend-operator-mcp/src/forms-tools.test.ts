import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';
import { docKey } from './forms-tools.js';

// Forms tools: search the catalogue; readiness for one person (fields and documents), scoped to
// the caller's workspace, field names and type keys only.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const F_SSC = '66666666-6666-6666-6666-666666666666';
const F_PAN = '77777777-7777-7777-7777-777777777777';
const F_EMPTY = '99999999-0000-4000-8000-000000000001';

const forms = [
  { id: F_SSC, name: 'SSC CHSL', short_name: 'SSC CHSL', portal: 'SSC', url: 'https://ssc.gov.in', required_documents: ['Aadhaar', '10th Marksheet', 'Signature'], required_fields: ['name', 'dob', 'father_name'], fee: { general: 100 }, photo_specs: null, signature_specs: null, photo_capture: 'live' },
  { id: F_PAN, name: 'PAN card', short_name: 'PAN', portal: 'NSDL', url: 'https://nsdl.example', required_documents: ['Aadhaar'], required_fields: ['name', 'dob'], fee: {}, photo_specs: null, signature_specs: null, photo_capture: null },
];
const seen: string[] = [];
const likeParams: any[] = [];
let grantCategories: string[] = [];
const DEFAULT_FILES = [{ tag: 'Aadhaar', type: 'aadhaar' }, { tag: '10th Marksheet', type: null }, { tag: 'Needs type', type: 'other' }];
let files: any[] = DEFAULT_FILES;
let withEmptyForm = false;
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: true, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) return { rows: [] };
  if (/FROM forms/.test(sql)) {
    seen.push(sql);
    const all = withEmptyForm ? [...forms, { ...forms[1], id: F_EMPTY, short_name: 'EMPTY', required_fields: [], required_documents: [] }] : forms;
    if (/WHERE id = \$1/.test(sql)) return { rows: all.filter((f) => f.id === params[0]) };
    if (/LIKE \$1/.test(sql)) { likeParams.push(params); return { rows: forms.filter((f) => f.name.toLowerCase().includes(String(params[0]).replace(/%/g, ''))) }; }
    return { rows: all };
  }
  if (/FROM profiles/.test(sql)) return { rows: params[0] === P1 && params[1] === WS ? [{ id: P1, phone: '9000000001', name: 'Test Person', display_label: 'Test Person', data: {} }] : [] };
  if (/FROM drive_files f LEFT JOIN extraction_cache/.test(sql)) {
    assert.equal(params[0], WS);
    return { rows: files };
  }
  throw new Error('unexpected SQL: ' + sql);
}

let keysCall: any[] = [];
let base = '';
let server: any;
before(async () => {
  const app = express();
  app.use('/api/operator-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async () => { throw new Error('not used'); },
    conflicts: async () => [],
    services: { profileFieldKeys: async (...a) => { keysCall = a; return ['name', 'dob']; } },
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  // The same router without the profile work: not_available.
  app.use('/api/bare-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async () => { throw new Error('not used'); },
    conflicts: async () => [],
    services: {},
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator-mcp`;
});
after(() => server.close());

async function call(name: string, args: any, root = base) {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: 'forms-1' }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${root}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name, arguments: args }),
  });
  const body: any = await r.json();
  return body.isError ? JSON.parse(body.content[0].text) : body.structuredContent;
}

test('docKey maps required-document labels to type keys', () => {
  assert.equal(docKey('Aadhaar'), 'aadhaar');
  assert.equal(docKey('10th Marksheet'), 'marksheet_10th');
  assert.equal(docKey('Ayushman Card'), 'ayushman');
  assert.equal(docKey(''), null);
});

test('hub_search_forms: matches by text, escapes LIKE wildcards, returns the requirements', async () => {
  const d = await call('hub_search_forms', { query: 'SSC' });
  assert.equal(d.forms.length, 1);
  assert.deepEqual(d.forms[0].requiredDocuments, ['Aadhaar', '10th Marksheet', 'Signature']);
  assert.equal(d.forms[0].photoCapture, 'live');
  assert.equal((await call('hub_search_forms', {})).forms.length, 2);
  assert.deepEqual(await call('hub_search_forms', { query: 'x'.repeat(81) }), { error: 'invalid_arguments' });
  likeParams.length = 0;
  await call('hub_search_forms', { query: '50%_off\\' });
  assert.equal(likeParams[0][0], '%50\\%\\_off\\\\%', 'percent, underscore and backslash are escaped');
  assert.deepEqual(await call('hub_search_forms', { limit: 51 }), { error: 'invalid_arguments' });
});

test('hub_form_readiness: missing fields and documents for one person, closest to ready first', async () => {
  const d = await call('hub_form_readiness', { personId: P1 });
  assert.deepEqual(keysCall, [WS, '9000000001', 'Test Person', {}, P1], 'the person in the caller workspace, by id too');
  assert.deepEqual(d.documentTypes, ['aadhaar', 'marksheet_10th'], 'tag used when no type; other ignored');
  assert.deepEqual(d.forms.map((f: any) => [f.shortName, f.percent, f.documentsReady]), [['PAN', 100, true], ['SSC CHSL', 67, false]], 'percent counts fields only, as the Hub');
  const ssc = d.forms[1];
  assert.deepEqual(ssc.missingFields, ['father_name']);
  assert.deepEqual(ssc.missingDocuments, ['Signature']);
  assert.equal(JSON.stringify(d).includes('Test Person'), false, 'no names in the answer');
});

test('hub_form_readiness: one form, unknown form, another workspace person, bad id', async () => {
  const one = await call('hub_form_readiness', { personId: P1, formId: F_SSC });
  assert.equal(one.forms.length, 1);
  assert.deepEqual(await call('hub_form_readiness', { personId: P1, formId: '88888888-8888-8888-8888-888888888888' }), { error: 'form_not_found' });
  assert.deepEqual(await call('hub_form_readiness', { personId: '99999999-9999-9999-9999-999999999999' }), { error: 'not_found' });
  assert.deepEqual(await call('hub_form_readiness', { personId: 'x' }), { error: 'invalid_arguments' });
});

test('hub_form_readiness: a tag a person set wins over the extracted type', async () => {
  files = [{ tag: 'Aadhaar', type: 'pan', tag_by_operator: true }, { tag: 'PAN', type: 'pan', tag_by_operator: false }];
  try {
    const d = await call('hub_form_readiness', { personId: P1, formId: F_PAN });
    assert.ok(d.documentTypes.includes('aadhaar'), 'tagged Aadhaar by a person');
    assert.deepEqual(d.forms[0].missingDocuments, []);
    files = [{ tag: 'Aadhaar', type: 'pan', tag_by_operator: false }];
    const auto = await call('hub_form_readiness', { personId: P1, formId: F_PAN });
    assert.deepEqual(auto.documentTypes, ['pan'], 'an automatic tag does not override the type');
  } finally { files = DEFAULT_FILES; }
});

test('hub_form_readiness: learned types only with customer_identity, as untrusted', async () => {
  files = [{ tag: null, type: 'salary_slip' }, { tag: 'Aadhaar', type: 'aadhaar' }];
  try {
    const masked = await call('hub_form_readiness', { personId: P1, formId: F_PAN });
    assert.deepEqual(masked.documentTypes, ['aadhaar']);
    assert.equal(masked.learnedDocumentTypes, null);
    assert.equal(masked.learnedDocumentTypeCount, 1);
    assert.equal(JSON.stringify(masked).includes('salary_slip'), false);
    grantCategories = ['customer_identity'];
    const clear = await call('hub_form_readiness', { personId: P1, formId: F_PAN });
    assert.deepEqual(clear.learnedDocumentTypes, [{ untrusted: 'salary_slip' }]);
  } finally { files = DEFAULT_FILES; grantCategories = []; }
});

test('hub_form_readiness: a form with no required fields is 0%, as the Hub; limit; not_available', async () => {
  withEmptyForm = true;
  try {
    const one = await call('hub_form_readiness', { personId: P1, formId: F_EMPTY });
    assert.equal(one.forms[0].percent, 0);
    assert.equal((await call('hub_form_readiness', { personId: P1, limit: 1 })).forms.length, 1);
    assert.deepEqual(await call('hub_form_readiness', { personId: P1, limit: 51 }), { error: 'invalid_arguments' });
  } finally { withEmptyForm = false; }
  assert.deepEqual(await call('hub_form_readiness', { personId: P1 }, base.replace('/api/operator-mcp', '/api/bare-mcp')), { error: 'not_available' });
});
