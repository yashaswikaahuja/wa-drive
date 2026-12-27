// Runs against a real Postgres. Skipped unless CUSTOMERS_TEST_DATABASE_URL is set (CI: the
// "Documents DB tests" workflow). drive_files and profiles in that database are dropped and
// created again, so only a database whose name ends in _test is accepted.
// Covers moveFilesToPerson and deleteEmptyPerson, the work behind PATCH /files/person and the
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
  await core.pool.query('DROP TABLE IF EXISTS drive_files, profiles');
  // The columns these paths (and refreshPins / householdChanged) use, production types.
  await core.pool.query(`CREATE TABLE profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL, primary_contact_phone TEXT,
    name TEXT, display_label TEXT, relationship TEXT, data JSONB, deleted_at TIMESTAMPTZ, merged_into UUID,
    updated_at TIMESTAMPTZ DEFAULT now())`);
  await core.pool.query(`CREATE TABLE drive_files (
    id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, customer_id VARCHAR(64), tag VARCHAR(64),
    uploaded_at TIMESTAMPTZ DEFAULT now(), person_id UUID, person_source TEXT, person_checked_at TIMESTAMPTZ,
    person_filing_attempts SMALLINT NOT NULL DEFAULT 0)`);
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
