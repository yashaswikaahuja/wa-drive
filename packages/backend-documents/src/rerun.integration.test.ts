// Runs against a real Postgres. Skipped unless DOCUMENTS_TEST_DATABASE_URL is set (CI: the
// "Documents DB tests" workflow). The tables drive_files and extraction_cache in that database
// are dropped and created again: never point this at a database you need.
//   DOCUMENTS_TEST_DATABASE_URL=postgres://cc:ccpass@localhost:5432/cc_documents_test pnpm test
// Covers the re-run's saveRerunResult and the Drive tag route's setOperatorTag together: new,
// unmarked, marked and plain-string rows, an operator type, another workspace, a failing tag
// write, and an operator tag that waits on the re-run's row lock (and the other way round),
// and the lock order of profile filing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const url = process.env.DOCUMENTS_TEST_DATABASE_URL;
const skip = url ? false : 'DOCUMENTS_TEST_DATABASE_URL not set';

const WS = '00000000-0000-4000-8000-0000000000d1';
const OTHER_WS = '00000000-0000-4000-8000-0000000000d2';
const photo = () => ({ document_type: { value: 'photo', source: 'document', confidence: 1 } });

let core: any;
let saveRerunResult: (f: string, w: string, s: any) => Promise<boolean>;
let cacheExtraction: (f: string, w: string, s: any) => Promise<boolean>;
let setOperatorTag: (f: string, w: string, t: string) => Promise<boolean>;
let upsertProfileFromExtraction: (w: string, phone: string, s: any, f?: string) => Promise<string | null>;
let OPERATOR_MARK_SQL: string;
let OPERATOR_TAG_SQL: string;
let deriveProfile: (w: string, phone: string, key: string, overrides?: any, opts?: { personId?: string | null }) => Promise<Record<string, any>>;

let syncReadingKeys: (q: any, w: string, s: { fileIds?: string[]; personIds?: string[] }) => Promise<number>;
let PERSON_KEY_SQL: (a: string) => string;

before(async () => {
  if (skip) return;
  // The tables below are dropped: only a database named *_test is accepted.
  const dbName = decodeURIComponent(new URL(String(url)).pathname.replace(/^\//, ''));
  if (!/_test$/.test(dbName)) throw new Error(`refusing to drop tables in "${dbName}": the database name must end in _test`);
  process.env.DATABASE_URL = url;
  core = await import('@cybercontrol/backend-core');
  core.setPool(core.createPool());
  ({ saveRerunResult, upsertProfileFromExtraction, cacheExtraction } = await import('./extraction.js'));
  ({ setOperatorTag, OPERATOR_MARK_SQL, OPERATOR_TAG_SQL } = await import('@cybercontrol/backend-drive'));
  ({ deriveProfile } = await import('./deriveProfile.js'));
  ({ syncReadingKeys, PERSON_KEY_SQL } = await import('./reading-keys.js'));
  await core.pool.query('DROP TABLE IF EXISTS drive_files, extraction_cache, profiles, extraction_jobs');
  // The columns these two paths use, with the production types (migrations 016, 020, extraction_cache).
  await core.pool.query(`CREATE TABLE drive_files (
    id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, tag VARCHAR(64), uploaded_at TIMESTAMPTZ DEFAULT now(),
    person_id UUID, person_source TEXT, customer_id VARCHAR(64), drive_file_id VARCHAR(255))`);
  // The re-queue's pick reads the job ledger (apps/backend/migrations/extraction_jobs.sql).
  await core.pool.query(`CREATE TABLE extraction_jobs (
    file_id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, phone TEXT, status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await core.pool.query(`CREATE TABLE extraction_cache (
    file_id TEXT PRIMARY KEY, workspace_id UUID NOT NULL, suggested JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT now(),
    person_key TEXT, phone TEXT)`);
  // What upsertProfileFromExtraction reads and writes.
  await core.pool.query(`CREATE TABLE profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL, primary_contact_phone TEXT,
    name TEXT, display_label TEXT, relationship TEXT, data JSONB, deleted_at TIMESTAMPTZ, merged_into UUID)`);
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

test('tagged before any stored result: the tag is kept and marked, even equal to the new label', { skip }, async () => {
  await file('early-tag', null, undefined);
  assert.equal(await setOperatorTag('early-tag', WS, 'Photo'), true, 'no cache row to mark yet');
  assert.equal(await saveRerunResult('early-tag', WS, photo()), true);
  let s = await state('early-tag');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, true);
  // A later re-run with another label leaves it.
  assert.equal(await saveRerunResult('early-tag', WS, { document_type: { value: 'form', source: 'document' } }), true);
  s = await state('early-tag');
  assert.equal(s.tag, 'Photo');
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

/** Resolves to 'pending' when `p` has not settled within `ms`. */
async function pendingAfter(p: Promise<unknown>, ms = 400): Promise<'pending' | 'settled'> {
  return Promise.race([p.then(() => 'settled' as const, () => 'settled' as const), new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);
}

/** Some session in this database is waiting on a lock (pending, and pending because of a lock). */
async function lockWaits(): Promise<number> {
  return Number((await core.pool.query(
    `SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  )).rows[0].n);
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
    assert.ok(await lockWaits() >= 1, 'and it waits on a lock');
    await op.query(OPERATOR_MARK_SQL, ['race1', WS]);
    await op.query(OPERATOR_TAG_SQL, ['Form', 'race1', WS]);
    await op.query('COMMIT');
    assert.equal(await rerun, true);
  } finally {
    op.release();
  }
  const s = await state('race1');
  assert.equal(s.tag, 'Form', 'the re-run read the committed mark after the lock');
  assert.equal(s.cache.document_type.tagByOperator, true);
});

/**
 * Test-only trigger: an automatic cache write for `fileId` (no `tagByOperator` yet) sleeps, so
 * the real function writing it holds the file row lock long enough for a contender to queue.
 * The tag route's own write (it sets the mark) is not slowed. Every promise `run` starts is
 * settled before the trigger is dropped.
 */
async function withSlowCacheWrite(fileId: string, run: (started: Array<Promise<unknown>>) => Promise<void>) {
  await core.pool.query(`CREATE OR REPLACE FUNCTION test_slow_cache() RETURNS trigger AS $$
    BEGIN
      IF NEW.file_id = TG_ARGV[0] AND coalesce(NEW.suggested->'document_type'->>'tagByOperator', '') <> 'true' THEN
        PERFORM pg_sleep(2.5);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await core.pool.query(`CREATE TRIGGER test_slow_cache BEFORE INSERT OR UPDATE ON extraction_cache
    FOR EACH ROW EXECUTE FUNCTION test_slow_cache('${fileId.replace(/'/g, "''")}')`);
  const started: Array<Promise<unknown>> = [];
  try {
    await run(started);
  } finally {
    await Promise.allSettled(started);
    await core.pool.query('DROP TRIGGER IF EXISTS test_slow_cache ON extraction_cache');
    await core.pool.query('DROP FUNCTION IF EXISTS test_slow_cache()');
  }
}

test('setOperatorTag waits for the real saveRerunResult holding the row lock, then lands last', { skip }, async () => {
  await file('race2', 'Form', { document_type: { value: 'form', source: 'document' } });
  await withSlowCacheWrite('race2', async (started) => {
    const rerun = saveRerunResult('race2', WS, photo());
    started.push(rerun);
    assert.equal(await pendingAfter(rerun, 300), 'pending', 'the re-run is inside its transaction');
    const manual = setOperatorTag('race2', WS, 'Aadhaar');
    started.push(manual);
    assert.equal(await pendingAfter(manual), 'pending', 'setOperatorTag must wait for the file row lock');
    assert.ok(await lockWaits() >= 1, 'and it waits on a lock');
    assert.equal(await rerun, true);
    assert.equal(await manual, true);
  });
  const s = await state('race2');
  assert.equal(s.tag, 'Aadhaar', 'the operator tag landed after the re-run');
  assert.equal(s.cache.document_type.value, 'photo', 'over the re-run result');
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
    assert.ok(await lockWaits() >= 1, 'and it waits on a lock');
    await x.query('COMMIT');
    assert.equal(await rerun, false, 'nothing saved over the operator type');
  } finally {
    x.release();
  }
  const s = await state('optype-late');
  assert.deepEqual(s.cache, op);
  assert.equal(s.tag, null, 'no tag written either');
});
test('profile filing locks the file row before the cache row (same order as the tag route)', { skip }, async () => {
  await file('filing', null, { document_type: { value: 'aadhaar', source: 'document' } });
  const holder = await core.pool.connect();
  const probe = await core.pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM drive_files WHERE id = $1 FOR UPDATE', ['filing']);
    // A made-up test phone and name, not customer data.
    const filed = upsertProfileFromExtraction(WS, '9000000001', { name: { value: 'Test Person' } }, 'filing');
    assert.equal(await pendingAfter(filed), 'pending', 'filing waits for the file row');
    assert.ok(await lockWaits() >= 1, 'on a lock');
    // While it waits it must not hold the cache row: with the cache first this would fail.
    await probe.query('BEGIN');
    await probe.query('SELECT 1 FROM extraction_cache WHERE file_id = $1 FOR UPDATE NOWAIT', ['filing']);
    await probe.query('ROLLBACK');
    await holder.query('COMMIT');
    assert.ok(await filed, 'the person was created');
  } finally {
    holder.release();
    probe.release();
  }
  const row = (await core.pool.query('SELECT f.person_id, c.person_key FROM drive_files f JOIN extraction_cache c ON c.file_id = f.id WHERE f.id = $1', ['filing'])).rows[0];
  assert.ok(row.person_id, 'filed under the person');
  assert.equal(row.person_key, 'testperson');
});
test('first stored result on a file already tagged by hand: the tag is marked', { skip }, async () => {
  await file('first-tagged', 'Photo', undefined); // tagged while the first extraction ran
  await cacheExtraction('first-tagged', WS, photo());
  const s = await state('first-tagged');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, true, 'a later re-run cannot take it for the automatic tag');
  assert.equal(await saveRerunResult('first-tagged', WS, { document_type: { value: 'form', source: 'document' } }), true);
  assert.equal((await state('first-tagged')).tag, 'Photo');
});

test('first stored result on an untagged file: tag filled, not marked; a rewrite keeps no false mark', { skip }, async () => {
  await file('first-plain', null, undefined);
  await cacheExtraction('first-plain', WS, photo());
  let s = await state('first-plain');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, undefined);
  await cacheExtraction('first-plain', WS, { document_type: { value: 'form', source: 'document' } });
  s = await state('first-plain');
  assert.equal(s.cache.document_type.tagByOperator, undefined, 'a rewrite does not mark the automatic tag');
});
test('first stored result on a "Needs type" file: the tag is replaced, not marked', { skip }, async () => {
  await file('first-needs', 'Needs type', undefined);
  assert.equal(await cacheExtraction('first-needs', WS, photo()), true);
  const s = await state('first-needs');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, undefined);
});

test("another workspace's cache row: nothing saved, and no tag written in this workspace", { skip }, async () => {
  await file('first-foreign', null, undefined);
  const theirs = { document_type: { value: 'pan', source: 'document' } };
  await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested) VALUES ($1, $2, $3)', ['first-foreign', OTHER_WS, JSON.stringify(theirs)]);
  assert.equal(await cacheExtraction('first-foreign', WS, photo()), false);
  const s = await state('first-foreign');
  assert.equal(s.tag, null, 'no automatic tag without a stored result');
  assert.deepEqual(s.cache, theirs, 'their row is untouched');
});

test('a failing tag write rolls back the first stored result', { skip }, async () => {
  await file('first-fail', null, undefined);
  await core.pool.query(`CREATE OR REPLACE FUNCTION test_fail_tag() RETURNS trigger AS $$
    BEGIN IF NEW.id = 'first-fail' THEN RAISE EXCEPTION 'test: tag write fails'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await core.pool.query('CREATE TRIGGER test_fail_tag BEFORE UPDATE ON drive_files FOR EACH ROW EXECUTE FUNCTION test_fail_tag()');
  try {
    assert.equal(await cacheExtraction('first-fail', WS, photo()), false);
  } finally {
    await core.pool.query('DROP TRIGGER IF EXISTS test_fail_tag ON drive_files');
    await core.pool.query('DROP FUNCTION IF EXISTS test_fail_tag()');
  }
  const s = await state('first-fail');
  assert.equal(s.cache, null, 'no result without its tag');
  assert.equal(s.tag, null);
});

test('a hand tag during the first cache write waits for it, lands last and marks the new row', { skip }, async () => {
  await file('first-race', null, undefined);
  await withSlowCacheWrite('first-race', async (started) => {
    const write = cacheExtraction('first-race', WS, photo());
    started.push(write);
    assert.equal(await pendingAfter(write, 300), 'pending', 'the first write is inside its transaction');
    const manual = setOperatorTag('first-race', WS, 'Photo');
    started.push(manual);
    assert.equal(await pendingAfter(manual), 'pending', 'setOperatorTag must wait for the file row lock');
    assert.ok(await lockWaits() >= 1, 'and it waits on a lock');
    assert.equal(await write, true);
    assert.equal(await manual, true);
  });
  const s = await state('first-race');
  assert.equal(s.tag, 'Photo');
  assert.equal(s.cache.document_type.tagByOperator, true, 'the same-label hand tag is protected');
  assert.equal(await saveRerunResult('first-race', WS, { document_type: { value: 'form', source: 'document' } }), true);
  assert.equal((await state('first-race')).tag, 'Photo', 'a later re-run keeps it');
});
// The re-queue's SQL files, run the way the workflow runs them: with_pick() in
// aws-mvp-extract-requeue.yml builds "WITH pick AS (\n<pick>\n)\n<body>;\n". Only the two psql
// variables become query parameters here ($1 workspace prefix, $2 days).
const sqlFile = (name: string) => readFileSync(new URL(`../sql/${name}`, import.meta.url), 'utf8');
const PICK_FILE = sqlFile('extract-requeue-pick.sql');
const APPLY_FILE = sqlFile('extract-requeue-apply.sql');
const withPick = (body: string) => `WITH pick AS (\n${PICK_FILE.replace(/\n+$/, '')}\n)\n${body.replace(/\n+$/, '')};\n`
  .replace(/:'ws_prefix'/g, '$1::text')
  .replace(/:'days'/g, '$2');
const PICK_SQL = withPick('SELECT * FROM pick');

test('the re-queue SQL files have no semicolons (the workflow refuses them)', () => {
  assert.equal(PICK_FILE.includes(';'), false);
  assert.equal(APPLY_FILE.includes(';'), false);
});

test('the re-queue picks automatic results and skips operator choices, live jobs and old files', { skip }, async () => {
  const PW = '00000000-0000-4000-8000-0000000000e1'; // its own workspace prefix: '00000000' is shared, so filter on the full id below
  const auto = (value: string, extra: any = {}) => ({ document_type: { value, source: 'document', ...extra } });
  const add = async (id: string, cache: any, opts: { tag?: string | null; days?: number; job?: [string, number]; driveId?: string } = {}) => {
    await core.pool.query(
      `INSERT INTO drive_files (id, workspace_id, tag, uploaded_at, customer_id, drive_file_id)
       VALUES ($1, $2, $3, now() - make_interval(days => $4), '9000000002', $5)`,
      [id, PW, opts.tag ?? null, opts.days ?? 1, opts.driveId ?? null],
    );
    await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested) VALUES ($1, $2, $3)', [id, PW, JSON.stringify(cache)]);
    if (opts.job) {
      await core.pool.query(
        `INSERT INTO extraction_jobs (file_id, workspace_id, status, updated_at) VALUES ($1, $2, $3, now() - make_interval(mins => $4))`,
        [id, PW, opts.job[0], opts.job[1]],
      );
    }
  };
  // Picked, one per reason.
  await add('pick-needs', { ...auto('other'), needs_type: true }, { tag: 'Needs type' });
  await add('pick-other', auto('other'), { tag: 'Other' });
  await add('pick-learned', auto('pay_slip'), { tag: 'Salary Slip' });
  await add('pick-form', auto('form'), { tag: 'Form' });
  await add('pick-marks', auto('marksheet_12th'), { tag: '12th Marksheet' });
  await add('pick-stale-job', auto('form'), { job: ['processing', 45] }); // a crashed worker's job
  await add('pick-done-job', auto('form'), { job: ['done', 5] });
  await add('pick-legacy', { document_type: 'form' }, { tag: 'Form' });
  await add('pick-drive-id', auto('form'), { driveId: 'another-google-id' });
  await add('pick-failed-job', auto('form'), { job: ['failed', 5] });
  await add('pick-marks-10', auto('marksheet_10th'), { tag: '10th Marksheet' });
  await add('pick-mark-false', auto('form', { tagByOperator: false }), { tag: 'Form' }); // only true protects
  await add('pick-processing-30', auto('form'), { job: ['processing', 30] }); // 30 minutes: a crashed worker
  // Skipped.
  await add('skip-operator-type', { document_type: { value: 'aadhaar', source: 'operator' } });
  await add('skip-operator-tag', auto('form', { tagByOperator: true }), { tag: 'Form' });
  await add('skip-seed', auto('aadhaar'), { tag: 'Aadhaar' });
  await add('skip-pending', auto('form'), { job: ['pending', 60] });
  await add('skip-processing', auto('form'), { job: ['processing', 5] });
  await add('skip-processing-29', auto('form'), { job: ['processing', 29] }); // still a live worker
  await add('skip-old', auto('form'), { days: 40 });

  const rows = (await core.pool.query(PICK_SQL, ['', '30'])).rows.filter((r: any) => r.workspace_id === PW);
  const picked = new Map<string, any>(rows.map((r: any) => [r.file_id, r]));
  assert.deepEqual([...picked.keys()].sort(), [
    'pick-done-job', 'pick-drive-id', 'pick-failed-job', 'pick-form', 'pick-learned', 'pick-legacy', 'pick-mark-false',
    'pick-marks', 'pick-marks-10', 'pick-needs', 'pick-other', 'pick-processing-30', 'pick-stale-job',
  ]);
  assert.equal(picked.get('pick-marks-10').reason, 'marksheet 10th/12th');
  assert.equal(picked.get('pick-form').no_job_row, true, 'no job row: picked since the coalesce fix');
  assert.equal(picked.get('pick-done-job').no_job_row, false);
  assert.equal(picked.get('pick-needs').reason, 'needs type');
  assert.equal(picked.get('pick-other').reason, 'other');
  assert.equal(picked.get('pick-learned').reason, 'learned type');
  assert.equal(picked.get('pick-form').reason, 'form');
  assert.equal(picked.get('pick-marks').reason, 'marksheet 10th/12th');
  assert.equal(picked.get('pick-legacy').plain_string, true);
  assert.equal(picked.get('pick-form').plain_string, false);
  assert.equal(picked.get('pick-drive-id').drive_id_ok, false, 'counted, not re-queued');
  assert.equal(picked.get('pick-form').drive_id_ok, true);
  assert.equal(picked.get('pick-form').phone, '9000000002');

  // The workspace prefix and the day window narrow it.
  assert.equal((await core.pool.query(PICK_SQL, ['ffffffff', '30'])).rows.length, 0, 'another workspace prefix');
  const wide = (await core.pool.query(PICK_SQL, [PW.slice(0, 8), '90'])).rows.filter((r: any) => r.workspace_id === PW);
  assert.ok(wide.some((r: any) => r.file_id === 'skip-old'), 'a 40-day-old file is picked with days = 90');
});
test('the re-queue write: new jobs inserted, finished ones reset, live ones and other Drive ids untouched', { skip }, async () => {
  const AW = '00000000-0000-4000-8000-0000000000e2';
  const add = async (id: string, job?: [string, number, number?], driveId?: string) => {
    await core.pool.query(
      `INSERT INTO drive_files (id, workspace_id, tag, uploaded_at, customer_id, drive_file_id) VALUES ($1, $2, 'Form', now() - interval '1 day', '9000000002', $3)`,
      [id, AW, driveId ?? null],
    );
    await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested) VALUES ($1, $2, $3)', [id, AW, JSON.stringify({ document_type: { value: 'form', source: 'document' } })]);
    if (job) {
      await core.pool.query(
        `INSERT INTO extraction_jobs (file_id, workspace_id, status, attempts, last_error, updated_at) VALUES ($1, $2, $3, $4, 'old error', now() - make_interval(mins => $5))`,
        [id, AW, job[0], job[2] ?? 3, job[1]],
      );
    }
  };
  await add('ap-new');                              // no job row: inserted
  await add('ap-done', ['done', 60]);               // finished: reset
  await add('ap-failed', ['failed', 60, 5]);        // failed: reset
  await add('ap-stale', ['processing', 45]);        // crashed worker: reset
  await add('ap-pending', ['pending', 60]);         // waiting already: left alone
  await add('ap-live', ['processing', 5]);          // a live worker: left alone
  await add('ap-drive-id', undefined, 'another-google-id'); // Google id only in drive_file_id: not inserted

  await core.pool.query(withPick(APPLY_FILE), [AW.slice(0, 8), '30']);
  const jobs = new Map<string, any>((await core.pool.query(
    `SELECT file_id, status, attempts, last_error, created_at < now() - interval '9 minutes' AS aged FROM extraction_jobs WHERE workspace_id = $1`, [AW],
  )).rows.map((r: any) => [r.file_id, r]));

  for (const id of ['ap-new', 'ap-done', 'ap-failed', 'ap-stale']) {
    assert.equal(jobs.get(id)?.status, 'pending', `${id} re-queued`);
    assert.equal(jobs.get(id)?.attempts, 0, `${id} attempts reset`);
    assert.equal(jobs.get(id)?.last_error, null, `${id} error cleared`);
    assert.equal(jobs.get(id)?.aged, true, `${id} is 10 minutes old, so the sweeper takes it`);
  }
  assert.deepEqual([jobs.get('ap-pending').status, jobs.get('ap-pending').attempts, jobs.get('ap-pending').last_error], ['pending', 3, 'old error'], 'pending: untouched');
  assert.deepEqual([jobs.get('ap-live').status, jobs.get('ap-live').attempts], ['processing', 3], 'live worker: untouched');
  assert.equal(jobs.has('ap-drive-id'), false, 'other Google id: not inserted');
});

// deriveProfile with personId: the filing is the truth (PERSON_READINGS_SQL). Made-up values.
const DP_PHONE = '919000000071';
const A = '00000000-0000-4000-8000-00000000a001';
const B = '00000000-0000-4000-8000-00000000b001';
async function reading(id: string, opts: { person?: string | null; source?: string | null; phone?: string | null; key?: string | null; ws?: string; fields: Record<string, string> }) {
  const ws = opts.ws ?? WS;
  const source = opts.source !== undefined ? opts.source : (opts.person ? 'operator' : null);
  await core.pool.query('INSERT INTO drive_files (id, workspace_id, person_id, person_source, customer_id) VALUES ($1, $2, $3, $4, $5)', [id, ws, opts.person ?? null, source, DP_PHONE]);
  const suggested: any = { document_type: { value: 'aadhaar' } };
  for (const [k, v] of Object.entries(opts.fields)) suggested[k] = { value: v, confidence: 0.9, documentType: 'aadhaar', documentId: id };
  await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested, person_key, phone) VALUES ($1, $2, $3, $4, $5)',
    [id, ws, JSON.stringify(suggested), opts.key ?? null, opts.phone ?? null]);
}
const keysOf = (p: Record<string, any>) => Object.keys(p).filter((k) => k !== 'phone').sort();

test('deriveProfile with personId: a filed reading without a key or under another phone spelling counts', { skip }, async () => {
  await reading('dp-nokey', { person: A, phone: null, key: null, fields: { father_name: 'Test Father' } });
  await reading('dp-phone', { person: A, phone: '9000000071', key: 'testa', fields: { address: 'Test Address' } });
  const before = await deriveProfile(WS, DP_PHONE, 'testa', {});
  assert.deepEqual(keysOf(before), [], 'by key alone both are missed (the old rule)');
  const after = await deriveProfile(WS, DP_PHONE, 'testa', {}, { personId: A });
  assert.deepEqual(keysOf(after), ['address', 'father_name']);
});

test('deriveProfile with personId: a reading moved to another person leaves this one', { skip }, async () => {
  await reading('dp-moved', { person: B, phone: DP_PHONE, key: 'testa', fields: { dob: '01/01/2000' } });
  await reading('dp-own', { person: null, phone: DP_PHONE, key: 'testa', fields: { gender: 'Female' } });
  const a = await deriveProfile(WS, DP_PHONE, 'testa', {}, { personId: A });
  assert.equal('dob' in a, false, 'filed under B now');
  assert.equal(a.gender?.value, 'Female', 'an unfiled reading under the key still counts');
  const b = await deriveProfile(WS, DP_PHONE, 'testb', {}, { personId: B });
  assert.equal(b.dob?.value, '01/01/2000', 'B gets it through the filing, under any key');
});

test('deriveProfile with personId: another workspace is never read; saved values still win', { skip }, async () => {
  // Its own filed reading without a key, so the bad-id check means something when run alone.
  await reading('dp-ws-nokey', { person: A, phone: null, key: null, fields: { religion: 'Test Religion' } });
  await reading('dp-other-ws', { person: A, phone: DP_PHONE, key: 'testa', ws: OTHER_WS, fields: { pincode: '000001' } });
  const a = await deriveProfile(WS, DP_PHONE, 'testa', { father_name: { value: 'Saved Father', source: 'manual' } }, { personId: A });
  assert.equal('pincode' in a, false);
  assert.equal(a.father_name.value, 'Saved Father');
  assert.equal(a.religion?.value, 'Test Religion', 'the filed reading counts with the id');
  const bad = await deriveProfile(WS, DP_PHONE, 'testa', {}, { personId: 'not-a-uuid' });
  assert.equal('religion' in bad, false, 'a bad id falls back to the old rule');
});

test('deriveProfile with personId: a pinned reading with a key counts by key (as the extension does); without a key, for the pinned person', { skip }, async () => {
  const PA = '00000000-0000-4000-8000-00000000a002';
  const PB = '00000000-0000-4000-8000-00000000b002';
  await reading('dp-pin', { person: PA, source: 'only_person', phone: DP_PHONE, key: 'testpinb', fields: { email: 'pin@example.test' } });
  await reading('dp-name', { person: PA, source: 'name', phone: DP_PHONE, key: 'testpinb', fields: { city: 'Test City' } });
  await reading('dp-pin-nokey', { person: PA, source: 'nearby', phone: null, key: null, fields: { state: 'Test State' } });
  const a = await deriveProfile(WS, DP_PHONE, 'testpina', {}, { personId: PA });
  assert.equal('email' in a, false, 'pinned to A, but the reading says B');
  assert.equal(a.city?.value, 'Test City', 'a name filing is firm');
  assert.equal(a.state?.value, 'Test State', 'a pinned reading without a key: no one else can claim it');
  const b = await deriveProfile(WS, DP_PHONE, 'testpinb', {}, { personId: PB });
  assert.equal(b.email?.value, 'pin@example.test', 'B gets it by key, as the extension does');
  assert.equal('city' in b, false, 'firmly filed under A');
  assert.equal('state' in b, false, 'pinned to A');
});

// Reading keys follow the filing (reading-keys.ts, migration 034). Made-up names and numbers.
const K_PHONE = '919000000081';
const jsKey = (x: string) => (x || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
async function kperson(label: string): Promise<string> {
  return (await core.pool.query(
    `INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data) VALUES ($1, $2, $3, $3, 'self', '{}') RETURNING id`,
    [WS, K_PHONE, label],
  )).rows[0].id;
}
async function kfile(id: string, personId: string | null, source: string | null, key: string | null, phone: string | null) {
  await core.pool.query('INSERT INTO drive_files (id, workspace_id, person_id, person_source, customer_id) VALUES ($1, $2, $3, $4, $5)', [id, WS, personId, source, K_PHONE]);
  await core.pool.query('INSERT INTO extraction_cache (file_id, workspace_id, suggested, person_key, phone) VALUES ($1, $2, $3, $4, $5)', [id, WS, '{}', key, phone]);
}
const keyOfFile = async (id: string) => (await core.pool.query('SELECT person_key, phone FROM extraction_cache WHERE file_id = $1', [id])).rows[0];

test('the SQL person key equals the Hub\'s (Latin with spaces, digits and dots; Devanagari)', { skip }, async () => {
  for (const name of ['Test K. Name 2', 'टेस्ट नाम', 'MiXeD-Case Name']) {
    const sql = (await core.pool.query(`SELECT ${PERSON_KEY_SQL('x')} AS k FROM (SELECT $1::text AS display_label, NULL::text AS name) x`, [name])).rows[0].k;
    assert.equal(sql, jsKey(name), name);
  }
});

test('syncReadingKeys: firm filings get the person\'s phone and key; pins and unfiled readings keep theirs', { skip }, async () => {
  const p = await kperson('Test Keys One');
  await kfile('rk-op', p, 'operator', 'someoneelse', K_PHONE);
  await kfile('rk-nokey', p, 'name', null, null);
  await kfile('rk-pin', p, 'only_person', 'pinnedkey', K_PHONE);
  await kfile('rk-free', null, null, 'freekey', K_PHONE);
  const n = await syncReadingKeys((t: string, v: any[]) => core.pool.query(t, v), WS, { personIds: [p] });
  assert.equal(n, 2);
  assert.deepEqual(await keyOfFile('rk-op'), { person_key: 'testkeysone', phone: K_PHONE });
  assert.deepEqual(await keyOfFile('rk-nokey'), { person_key: 'testkeysone', phone: K_PHONE });
  assert.equal((await keyOfFile('rk-pin')).person_key, 'pinnedkey');
  assert.equal((await keyOfFile('rk-free')).person_key, 'freekey');
  assert.equal(await syncReadingKeys((t: string, v: any[]) => core.pool.query(t, v), WS, { personIds: [p] }), 0, 'nothing left to change');
  assert.equal(await syncReadingKeys((t: string, v: any[]) => core.pool.query(t, v), OTHER_WS, { personIds: [p] }), 0, 'another workspace changes nothing');
});

test('migration 034 fixes existing rows, keeps the old values, and runs twice without harm', { skip }, async () => {
  const p = await kperson('Test Keys Two');
  await kfile('rk-mig', p, 'operator', 'wrongkey', '9000000081');
  const sql = readFileSync(new URL('../../../apps/backend/migrations/034_reading_keys_follow_filing.sql', import.meta.url), 'utf8');
  await core.pool.query(sql);
  await core.pool.query(sql);
  assert.deepEqual(await keyOfFile('rk-mig'), { person_key: 'testkeystwo', phone: K_PHONE });
  const b = (await core.pool.query('SELECT phone, person_key, new_phone, new_person_key FROM extraction_cache_keys_before_034 WHERE file_id = $1', ['rk-mig'])).rows[0];
  assert.deepEqual(b, { phone: '9000000081', person_key: 'wrongkey', new_phone: K_PHONE, new_person_key: 'testkeystwo' }, 'the old and new values, for an undo');
});

test('migration 034: the undo in its header restores only rows that still hold the 034 values', { skip }, async () => {
  const p = await kperson('Test Keys Three');
  await kfile('rk-undo', p, 'operator', 'oldkeyone', '9000000081');
  await kfile('rk-later', p, 'operator', 'oldkeytwo', '9000000081');
  const sql = readFileSync(new URL('../../../apps/backend/migrations/034_reading_keys_follow_filing.sql', import.meta.url), 'utf8');
  await core.pool.query('DROP TABLE IF EXISTS extraction_cache_keys_before_034');
  await core.pool.query(sql);
  await core.pool.query("UPDATE extraction_cache SET person_key = 'renamedlater' WHERE file_id = 'rk-later'");
  const lines = sql.replace(/\r\n/g, '\n').split('\n');
  const from = lines.findIndex((l) => l.startsWith('--   UPDATE extraction_cache c SET phone = b.phone'));
  const undo = lines.slice(from, lines.findIndex((l, i) => i > from && l.trimEnd().endsWith(';')) + 1).map((l) => l.replace(/^--/, '')).join('\n');
  assert.ok(from > 0 && undo.includes('new_person_key'), 'the undo is in the header');
  await core.pool.query(undo);
  assert.deepEqual(await keyOfFile('rk-undo'), { person_key: 'oldkeyone', phone: '9000000081' }, 'restored');
  assert.equal((await keyOfFile('rk-later')).person_key, 'renamedlater', 're-keyed after 034: kept');
  await core.pool.query('DROP TABLE extraction_cache_keys_before_034');
});
