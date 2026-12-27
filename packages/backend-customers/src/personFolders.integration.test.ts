// Runs against a real Postgres. Skipped unless CUSTOMERS_TEST_DATABASE_URL is set (CI: the
// "Documents DB tests" workflow). drive_files and profiles in that database are dropped and
// created again, so only a database whose name ends in _test is accepted.
// Covers moveFilesToPerson, deleteEmptyPerson, renamePerson, mergePeople, createPerson and setPersonFields, the work behind PATCH /files/person and the
// Hub tools hub_move_files / hub_delete_person: the real SQL, workspace scoping, the recorded
// previous filing, and the per-phone lock between a delete and automatic filing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.CUSTOMERS_TEST_DATABASE_URL;
const skip = url ? false : 'CUSTOMERS_TEST_DATABASE_URL not set';

const WS = '00000000-0000-4000-8000-0000000000c1';
const OTHER_WS = '00000000-0000-4000-8000-0000000000c2';
const PHONE = '9000000003'; // made-up test numbers, not customer data
const OTHER_PHONE = '9000000004';

let core: any;
let pf: typeof import('./personFolders.js');

before(async () => {
  if (skip) return;
  const dbName = decodeURIComponent(new URL(String(url)).pathname.replace(/^\//, ''));
  if (!/_test$/.test(dbName)) throw new Error(`refusing to drop tables in "${dbName}": the database name must end in _test`);
  process.env.DATABASE_URL = url;
  core = await import('@cybercontrol/backend-core');
  core.setPool(core.createPool());
  pf = await import('./personFolders.js');
  await core.pool.query('DROP TABLE IF EXISTS drive_files, profiles, extraction_cache');
  // The columns these paths (and refreshPins / householdChanged) use, production types.
  await core.pool.query(`CREATE TABLE profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL, primary_contact_phone TEXT,
    name TEXT, display_label TEXT, relationship TEXT, data JSONB, deleted_at TIMESTAMPTZ, merged_into UUID,
    created_by UUID, updated_by UUID,
    updated_at TIMESTAMPTZ DEFAULT now())`);
  await core.pool.query(`CREATE TABLE drive_files (
    id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, customer_id VARCHAR(64), tag VARCHAR(64),
    uploaded_at TIMESTAMPTZ DEFAULT now(), person_id UUID, person_source TEXT, person_checked_at TIMESTAMPTZ,
    person_filing_attempts SMALLINT NOT NULL DEFAULT 0)`);
  // The rows rename and merge re-key (person_key).
  await core.pool.query(`CREATE TABLE extraction_cache (file_id TEXT, workspace_id UUID NOT NULL, phone TEXT, person_key TEXT)`);
});

after(async () => {
  if (skip) return;
  await new Promise((r) => setTimeout(r, 300)); // let the fire-and-forget pins finish
  await core.pool.end();
});

async function person(name: string, phone = PHONE, ws = WS): Promise<string> {
  return (await core.pool.query(
    `INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data) VALUES ($1, $2, $3, $3, 'self', '{}') RETURNING id`,
    [ws, phone, name],
  )).rows[0].id;
}
async function file(id: string, personId: string | null, opts: { phone?: string; ws?: string; source?: string } = {}) {
  await core.pool.query(
    'INSERT INTO drive_files (id, workspace_id, customer_id, person_id, person_source) VALUES ($1, $2, $3, $4, $5)',
    [id, opts.ws ?? WS, opts.phone ?? PHONE, personId, opts.source ?? (personId ? 'name' : null)],
  );
}
const filing = async (id: string) => (await core.pool.query('SELECT person_id, person_source FROM drive_files WHERE id = $1', [id])).rows[0];

test('a move files the files to the person as an operator decision and returns the previous filing', { skip }, async () => {
  const a = await person('Test A');
  const b = await person('Test B');
  await file('mv-1', a);
  await file('mv-2', null);
  const out = await pf.moveFilesToPerson(WS, ['mv-1', 'mv-2'], b);
  assert.deepEqual(out, {
    ok: true, moved: 2,
    previous: [{ fileId: 'mv-1', personId: a, personSource: 'name' }, { fileId: 'mv-2', personId: null, personSource: null }],
  });
  assert.deepEqual(await filing('mv-1'), { person_id: b, person_source: 'operator' });
  assert.deepEqual(await filing('mv-2'), { person_id: b, person_source: 'operator' });
  // To Unsorted.
  assert.equal((await pf.moveFilesToPerson(WS, ['mv-1'], null)).ok, true);
  assert.deepEqual(await filing('mv-1'), { person_id: null, person_source: 'operator' });
});

test('a move is refused: unknown file, another workspace, mixed phones, a person on another phone', { skip }, async () => {
  const p = await person('Test C');
  const elsewhere = await person('Test D', OTHER_PHONE);
  await file('rf-1', null);
  await file('rf-2', null, { phone: OTHER_PHONE });
  await file('rf-foreign', null, { ws: OTHER_WS });
  assert.deepEqual(await pf.moveFilesToPerson(WS, ['rf-1', 'nope-xyz'], p), { ok: false, code: 'file_not_found' });
  assert.deepEqual(await pf.moveFilesToPerson(WS, ['rf-foreign'], p), { ok: false, code: 'file_not_found' }, 'a foreign file looks missing');
  assert.deepEqual(await pf.moveFilesToPerson(WS, ['rf-1', 'rf-2'], p), { ok: false, code: 'mixed_phones' });
  assert.deepEqual(await pf.moveFilesToPerson(WS, ['rf-1'], elsewhere), { ok: false, code: 'wrong_person' });
  assert.deepEqual(await filing('rf-1'), { person_id: null, person_source: null }, 'nothing changed');
});

test('a deleted person is refused before anything moves', { skip }, async () => {
  const p = await person('Test E');
  await file('gone-1', null);
  await core.pool.query('UPDATE profiles SET deleted_at = now() WHERE id = $1', [p]);
  assert.deepEqual(await pf.moveFilesToPerson(WS, ['gone-1'], p), { ok: false, code: 'wrong_person' });
});

test('delete: refused while the person has files, done once they are moved', { skip }, async () => {
  const p = await person('Test F');
  const q = await person('Test G');
  await file('del-1', p);
  assert.deepEqual(await pf.deleteEmptyPerson(WS, p), { ok: false, code: 'person_has_files', files: 1 });
  assert.equal((await core.pool.query('SELECT deleted_at FROM profiles WHERE id = $1', [p])).rows[0].deleted_at, null);
  await pf.moveFilesToPerson(WS, ['del-1'], q);
  assert.deepEqual(await pf.deleteEmptyPerson(WS, p), { ok: true });
  assert.notEqual((await core.pool.query('SELECT deleted_at FROM profiles WHERE id = $1', [p])).rows[0].deleted_at, null, 'soft deleted');
  assert.deepEqual(await pf.deleteEmptyPerson(WS, p), { ok: false, code: 'person_not_found' }, 'already gone');
  assert.deepEqual(await pf.deleteEmptyPerson(OTHER_WS, q), { ok: false, code: 'person_not_found' }, 'another workspace');
});

test('delete waits for automatic filing holding the phone lock, then sees the new file', { skip }, async () => {
  const p = await person('Test H');
  await file('race-1', null);
  const filer = await core.pool.connect();
  try {
    // What upsertProfileFromExtraction does: the per-phone lock, then file to the person.
    await filer.query('BEGIN');
    await filer.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile:${WS}:${PHONE}`]);
    const del = pf.deleteEmptyPerson(WS, p);
    const state = await Promise.race([del.then(() => 'settled'), new Promise((r) => setTimeout(() => r('pending'), 400))]);
    assert.equal(state, 'pending', 'the delete waits for the lock');
    await filer.query("UPDATE drive_files SET person_id = $1, person_source = 'name' WHERE id = 'race-1'", [p]);
    await filer.query('COMMIT');
    assert.deepEqual(await del, { ok: false, code: 'person_has_files', files: 1 }, 'not deleted under a file just filed');
  } finally {
    filer.release();
  }
});

const USER = '00000000-0000-4000-8000-0000000000aa';
const keyOf = async (fileId: string) => (await core.pool.query('SELECT person_key FROM extraction_cache WHERE file_id = $1', [fileId])).rows[0]?.person_key;

test('createPerson: a new person on the phone; the same name again is refused with their id', { skip }, async () => {
  const made = await pf.createPerson(WS, '+91 90000-00005', 'Test Create', 'son', USER);
  assert.equal(made.ok, true);
  const id = (made as any).id;
  const row = (await core.pool.query('SELECT primary_contact_phone, display_label, relationship, created_by FROM profiles WHERE id = $1', [id])).rows[0];
  assert.deepEqual(row, { primary_contact_phone: '919000000005', display_label: 'Test Create', relationship: 'son', created_by: USER }, 'digits only');
  assert.deepEqual(await pf.createPerson(WS, '919000000005', 'test  create', null, USER), { ok: false, code: 'name_taken', personId: id }, 'same name key');
  assert.deepEqual(await pf.createPerson(WS, '12345', 'Test X', null, USER), { ok: false, code: 'invalid_phone' });
  assert.deepEqual(await pf.createPerson(WS, '919000000005', '1', null, USER), { ok: false, code: 'invalid_name' });
  assert.deepEqual(await pf.createPerson(WS, '919000000005', 'Test Y', 'boss', USER), { ok: false, code: 'invalid_relationship' });
  assert.equal((await pf.createPerson(OTHER_WS, '919000000005', 'Test Create', null, USER)).ok, true, 'another workspace is separate');
});

test('setPersonFields: saved as the operator, null removes, previous says what was there', { skip }, async () => {
  const p = await person('Test Fields');
  const r1 = await pf.setPersonFields(WS, p, { father_name: ' Test Father ', dob: '01/01/2000' }, USER, true);
  assert.deepEqual(r1, { ok: true, id: p, saved: ['father_name', 'dob'], previous: { father_name: false, dob: false } });
  let data = (await core.pool.query('SELECT data, updated_by FROM profiles WHERE id = $1', [p])).rows[0];
  assert.equal(data.data.father_name.value, 'Test Father', 'trimmed');
  assert.equal(data.data.father_name.source, 'manual');
  assert.equal(data.data.father_name.confirmedBy, USER);
  assert.equal(data.data.father_name.viaAi, true);
  assert.equal(data.updated_by, USER);
  const r2 = await pf.setPersonFields(WS, p, { dob: null }, USER);
  assert.deepEqual(r2, { ok: true, id: p, saved: ['dob'], previous: { dob: true } });
  data = (await core.pool.query('SELECT data FROM profiles WHERE id = $1', [p])).rows[0].data;
  assert.equal('dob' in data, false);
  assert.ok(data.father_name, 'other values kept');
  assert.deepEqual(await pf.setPersonFields(WS, p, { 'Bad Key': 'x' }, USER), { ok: false, code: 'invalid_fields' });
  assert.deepEqual(await pf.setPersonFields(WS, p, { name: 7 }, USER), { ok: false, code: 'invalid_fields' });
  assert.deepEqual(await pf.setPersonFields(WS, p, {}, USER), { ok: false, code: 'invalid_fields' });
  assert.deepEqual(await pf.setPersonFields(OTHER_WS, p, { dob: 'x' }, USER), { ok: false, code: 'person_not_found' });
});

test('renamePerson: renames and re-keys the extractions; a name another person has is refused', { skip }, async () => {
  const p = await person('Test Old Name');
  const other = await person('Test Taken');
  await core.pool.query("INSERT INTO extraction_cache (file_id, workspace_id, phone, person_key) VALUES ('rn-1', $1, $2, 'testoldname')", [WS, PHONE]);
  assert.deepEqual(await pf.renamePerson(WS, p, 'Test New Name', USER), { ok: true, id: p, name: 'Test New Name' });
  assert.equal(await keyOf('rn-1'), 'testnewname');
  assert.deepEqual(await pf.renamePerson(WS, p, 'Test Taken', USER), { ok: false, code: 'name_taken', personId: other });
  assert.deepEqual(await pf.renamePerson(WS, p, 'x', USER), { ok: false, code: 'invalid_name' });
  assert.deepEqual(await pf.renamePerson(OTHER_WS, p, 'Test Z', USER), { ok: false, code: 'person_not_found' });
});

test('mergePeople: files, extractions and values move into the kept person; the other is gone', { skip }, async () => {
  const from = await person('Test Merge From');
  const into = await person('Test Merge Into');
  await core.pool.query(`UPDATE profiles SET data = '{"a":{"value":"from"},"b":{"value":"only-from"}}' WHERE id = $1`, [from]);
  await core.pool.query(`UPDATE profiles SET data = '{"a":{"value":"into"}}' WHERE id = $1`, [into]);
  await file('mg-1', from);
  await file('mg-2', from, { source: 'operator' });
  await core.pool.query("INSERT INTO extraction_cache (file_id, workspace_id, phone, person_key) VALUES ('mg-1', $1, $2, 'testmergefrom')", [WS, PHONE]);
  assert.deepEqual(await pf.mergePeople(WS, from, into, USER), { ok: true, id: into, movedFiles: 2 });
  assert.deepEqual(await filing('mg-1'), { person_id: into, person_source: 'name' }, 'name links stay name');
  assert.deepEqual(await filing('mg-2'), { person_id: into, person_source: 'operator' });
  assert.equal(await keyOf('mg-1'), 'testmergeinto');
  const kept = (await core.pool.query('SELECT data FROM profiles WHERE id = $1', [into])).rows[0].data;
  assert.deepEqual(kept, { a: { value: 'into' }, b: { value: 'only-from' } }, 'the kept person wins');
  const gone = (await core.pool.query('SELECT deleted_at, merged_into FROM profiles WHERE id = $1', [from])).rows[0];
  assert.notEqual(gone.deleted_at, null);
  assert.equal(gone.merged_into, into);
  assert.deepEqual(await pf.mergePeople(WS, into, into, USER), { ok: false, code: 'same_person' });
  const far = await person('Test Far', OTHER_PHONE);
  assert.deepEqual(await pf.mergePeople(WS, far, into, USER), { ok: false, code: 'different_phones' });
  assert.deepEqual(await pf.mergePeople(OTHER_WS, far, into, USER), { ok: false, code: 'person_not_found' });
});