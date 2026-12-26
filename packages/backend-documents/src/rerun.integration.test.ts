// Runs against a real Postgres. Skipped unless DOCUMENTS_TEST_DATABASE_URL is set (CI: the
// "Documents DB tests" workflow). The tables drive_files and extraction_cache in that database
// are dropped and created again: never point this at a database you need.
//   DOCUMENTS_TEST_DATABASE_URL=postgres://cc:ccpass@localhost:5432/cc_documents_test pnpm test
// Covers the re-run's saveRerunResult and the Drive tag route's setOperatorTag together: new,
// unmarked, marked and plain-string rows, an operator type, another workspace, a failing tag
// write, and an operator tag that waits on the re-run's row lock (and the other way round).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.DOCUMENTS_TEST_DATABASE_URL;
const skip = url ? false : 'DOCUMENTS_TEST_DATABASE_URL not set';

const WS = '00000000-0000-4000-8000-0000000000d1';
const OTHER_WS = '00000000-0000-4000-8000-0000000000d2';
const photo = () => ({ document_type: { value: 'photo', source: 'document', confidence: 1 } });

let core: any;
let saveRerunResult: (f: string, w: string, s: any) => Promise<boolean>;
let setOperatorTag: (f: string, w: string, t: string) => Promise<boolean>;

before(async () => {
  if (skip) return;
  // The tables below are dropped: only a database named *_test is accepted.
  const dbName = decodeURIComponent(new URL(String(url)).pathname.replace(/^\//, ''));
  if (!/_test$/.test(dbName)) throw new Error(`refusing to drop tables in "${dbName}": the database name must end in _test`);
  process.env.DATABASE_URL = url;
  core = await import('@cybercontrol/backend-core');
  core.setPool(core.createPool());
  ({ saveRerunResult } = await import('./extraction.js'));
  ({ setOperatorTag } = await import('@cybercontrol/backend-drive'));
  await core.pool.query('DROP TABLE IF EXISTS drive_files, extraction_cache');
  // The columns these two paths use, with the production types (migrations 016, 020, extraction_cache).
  await core.pool.query(`CREATE TABLE drive_files (
    id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, tag VARCHAR(64), uploaded_at TIMESTAMPTZ DEFAULT now())`);
  await core.pool.query(`CREATE TABLE extraction_cache (
    file_id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, suggested JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`);
});

after(async () => {
  if (skip) return;
  await core.pool.end();
});

async function file(id: string, tag: string | null, cache: any, ws = WS) {
  await core.pool.query('INSERT INTO drive_files (id, workspace_id, tag) VALUES ($1, $2, $3)', [id, ws, tag]);
  if (cache !== undefined) {
    await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested) VALUES ($1, $2, $3)', [id, ws, JSON.stringify(cache)]);
  }
}
async function state(id: string) {
  const tag = (await core.pool.query('SELECT tag FROM drive_files WHERE id = $1', [id])).rows[0]?.tag ?? null;
  const cache = (await core.pool.query('SELECT suggested FROM extraction_cache WHERE file_id = $1', [id])).rows[0]?.suggested ?? null;
  return { tag, cache };
}

test('new file: the re-run writes its result and tag', { skip }, async () => {
  await file('new', null, undefined);
  assert.equal(await saveRerunResult('new', WS, photo()), true);
  const s = await state('new');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.value, 'photo');
  assert.equal(s.cache.document_type.tagByOperator, undefined);
});

test('unmarked row: the old automatic tag is replaced', { skip }, async () => {
  await file('auto', 'Form', { document_type: { value: 'form', source: 'document' } });
  assert.equal(await saveRerunResult('auto', WS, photo()), true);
  assert.equal((await state('auto')).tag, 'Photo');
});

test('marked row: the operator tag (equal to the old automatic one) stays and stays marked', { skip }, async () => {
  await file('marked', 'Form', { document_type: { value: 'form', source: 'document' } });
  assert.equal(await setOperatorTag('marked', WS, 'Form'), true);
  assert.equal((await state('marked')).cache.document_type.tagByOperator, true);
  assert.equal(await saveRerunResult('marked', WS, photo()), true);
  const s = await state('marked');
  assert.equal(s.tag, 'Form');
  assert.equal(s.cache.document_type.value, 'photo', 'the stored type is still updated');
  assert.equal(s.cache.document_type.tagByOperator, true, 'the mark outlives the re-run');
});

test('plain-string row: the tag route upgrades it, and a re-run keeps the tag', { skip }, async () => {
  await file('legacy', 'Form', { document_type: 'form' });
  assert.equal(await setOperatorTag('legacy', WS, 'Form'), true);
  assert.deepEqual((await state('legacy')).cache.document_type, { value: 'form', tagByOperator: true });
  assert.equal(await saveRerunResult('legacy', WS, photo()), true);
  assert.equal((await state('legacy')).tag, 'Form');
});

test('plain-string row never re-tagged: a real tag is kept and marked; empty is filled', { skip }, async () => {
  await file('legacy-ai', 'Other', { document_type: 'other' });
  await saveRerunResult('legacy-ai', WS, photo());
  let s = await state('legacy-ai');
  assert.equal(s.tag, 'Other');
  assert.equal(s.cache.document_type.tagByOperator, true);

  await file('legacy-empty', 'Needs type', { document_type: 'other' });
  await saveRerunResult('legacy-empty', WS, photo());
  s = await state('legacy-empty');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, undefined);
});

test('operator-set type: the re-run writes nothing', { skip }, async () => {
  const op = { document_type: { value: 'aadhaar', source: 'operator' } };
  await file('optype', 'Aadhaar', op);
  assert.equal(await saveRerunResult('optype', WS, photo()), false);
  const s = await state('optype');
  assert.equal(s.tag, 'Aadhaar');
  assert.deepEqual(s.cache, op);
});

test('another workspace: neither path changes the file', { skip }, async () => {
  await file('foreign', 'Form', { document_type: { value: 'form', source: 'document' } }, OTHER_WS);
  assert.equal(await setOperatorTag('foreign', WS, 'Aadhaar'), false);
  assert.equal(await saveRerunResult('foreign', WS, photo()), false);
  const s = await state('foreign');
  assert.equal(s.tag, 'Form');
  assert.equal(s.cache.document_type.tagByOperator, undefined);
});

test('a failing tag write rolls back the mark too', { skip }, async () => {
  await file('fail', 'Form', { document_type: { value: 'form', source: 'document' } });
  await assert.rejects(setOperatorTag('fail', WS, 'x'.repeat(65)), 'longer than VARCHAR(64)');
  const s = await state('fail');
  assert.equal(s.tag, 'Form');
  assert.equal(s.cache.document_type.tagByOperator, undefined, 'no mark without the tag');
});

/** Resolves to 'pending' when `p` has not settled within `ms` (it is waiting on a lock). */
async function pendingAfter(p: Promise<unknown>, ms = 400): Promise<'pending' | 'settled'> {
  return Promise.race([p.then(() => 'settled' as const, () => 'settled' as const), new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);
}

test('the re-run takes the row lock: it waits for an operator tag in progress, then keeps it', { skip }, async () => {
  await file('race1', 'Form', { document_type: { value: 'form', source: 'document' } });
  const op = await core.pool.connect();
  try {
    // The tag route's transaction (setOperatorTag's statements), held open with the row locked.
    await op.query('BEGIN');
    await op.query('SELECT 1 FROM drive_files WHERE id = $1 FOR UPDATE', ['race1']);
    const rerun = saveRerunResult('race1', WS, photo());
    assert.equal(await pendingAfter(rerun), 'pending', 'saveRerunResult must wait for the file row lock');
    await op.query(`UPDATE extraction_cache SET suggested = jsonb_set(suggested, '{document_type,tagByOperator}', 'true'::jsonb) WHERE file_id = $1`, ['race1']);
    await op.query('UPDATE drive_files SET tag = $1 WHERE id = $2', ['Form', 'race1']);
    await op.query('COMMIT');
    assert.equal(await rerun, true);
  } finally {
    op.release();
  }
  const s = await state('race1');
  assert.equal(s.tag, 'Form', 'the re-run read the committed mark after the lock');
  assert.equal(s.cache.document_type.tagByOperator, true);
});

test('setOperatorTag takes the row lock: it waits for a re-run in progress, then lands last', { skip }, async () => {
  await file('race2', 'Form', { document_type: { value: 'form', source: 'document' } });
  const rr = await core.pool.connect();
  try {
    // saveRerunResult's transaction for an unmarked row with the old automatic tag, held open.
    await rr.query('BEGIN');
    await rr.query('SELECT tag FROM drive_files WHERE id = $1 FOR UPDATE', ['race2']);
    const manual = setOperatorTag('race2', WS, 'Aadhaar');
    assert.equal(await pendingAfter(manual), 'pending', 'setOperatorTag must wait for the file row lock');
    await rr.query(`UPDATE extraction_cache SET suggested = $1 WHERE file_id = $2`, [JSON.stringify(photo()), 'race2']);
    await rr.query('UPDATE drive_files SET tag = $1 WHERE id = $2', ['Photo', 'race2']);
    await rr.query('COMMIT');
    assert.equal(await manual, true);
  } finally {
    rr.release();
  }
  const s = await state('race2');
  assert.equal(s.tag, 'Aadhaar');
  assert.equal(s.cache.document_type.tagByOperator, true);
});

test('no cache row at the re-run read: an operator type saved meanwhile is not overwritten', { skip }, async () => {
  await file('optype-late', null, undefined);
  const op = { document_type: { value: 'aadhaar', source: 'operator' } };
  const x = await core.pool.connect();
  try {
    // An operator type being saved (uncommitted): the re-run's read sees no row, and its insert
    // waits on the same key until this commits.
    await x.query('BEGIN');
    await x.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested) VALUES ($1, $2, $3)', ['optype-late', WS, JSON.stringify(op)]);
    const rerun = saveRerunResult('optype-late', WS, photo());
    assert.equal(await pendingAfter(rerun), 'pending', 'the insert waits on the uncommitted key');
    await x.query('COMMIT');
    assert.equal(await rerun, false, 'nothing saved over the operator type');
  } finally {
    x.release();
  }
  const s = await state('optype-late');
  assert.deepEqual(s.cache, op);
  assert.equal(s.tag, null, 'no tag written either');
});