// Runs against a real Postgres. Skipped unless JOBS_TEST_DATABASE_URL is set (CI: the "Documents DB
// tests" workflow). jobs, profiles, sessions and service_types in that database are dropped and
// created again, so only a database whose name ends in _test is accepted.
// Covers the cross-cafe fix: a job's person must be a person of the job's workspace (createJob,
// listHubJobs, loadJobForDispatch, updateJobStatus) and migration 032's foreign key.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = process.env.JOBS_TEST_DATABASE_URL;
const skip = url ? false : 'JOBS_TEST_DATABASE_URL not set';

const WS = '00000000-0000-4000-8000-0000000000d1';
const OTHER_WS = '00000000-0000-4000-8000-0000000000d2';
const USER = '00000000-0000-4000-8000-0000000000e1';

let core: any;
let jobs: typeof import('./jobs.js');

before(async () => {
  if (skip) return;
  const dbName = decodeURIComponent(new URL(String(url)).pathname.replace(/^\//, ''));
  if (!/_test$/.test(dbName)) throw new Error(`refusing to drop tables in "${dbName}": the database name must end in _test`);
  process.env.DATABASE_URL = url;
  core = await import('@cybercontrol/backend-core');
  core.setPool(core.createPool());
  jobs = await import('./jobs.js');
  const q = (s: string) => core.pool.query(s);
  await q('DROP TABLE IF EXISTS jobs, sessions, service_types, profiles CASCADE');
  // The columns these paths use, production types (001_initial.sql, 002_jobs_services.sql).
  await q(`CREATE TABLE profiles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL,
    primary_contact_phone VARCHAR(20), name VARCHAR(255), data JSONB NOT NULL DEFAULT '{}', deleted_at TIMESTAMPTZ)`);
  await q(`CREATE TABLE service_types (id VARCHAR(50) PRIMARY KEY, label VARCHAR(100) NOT NULL, icon VARCHAR(10) NOT NULL DEFAULT '',
    execution_type VARCHAR(50) NOT NULL, requires_extension BOOLEAN DEFAULT false, requires_documents BOOLEAN DEFAULT false,
    requires_review BOOLEAN DEFAULT true, config JSONB, sort_order INTEGER DEFAULT 0, active BOOLEAN DEFAULT true)`);
  await q(`CREATE TABLE sessions (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL)`);
  await q(`CREATE TABLE jobs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id UUID NOT NULL, user_id UUID NOT NULL,
    profile_id UUID NOT NULL REFERENCES profiles(id), service_type VARCHAR(50) NOT NULL REFERENCES service_types(id),
    status VARCHAR(30) NOT NULL DEFAULT 'queued', metadata JSONB, session_id UUID REFERENCES sessions(id), notes TEXT,
    started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`);
  await q(`INSERT INTO service_types (id, label, execution_type) VALUES ('form_filling', 'Form filling', 'form_filling')`);
  await q(`INSERT INTO service_types (id, label, execution_type, active) VALUES ('old_service', 'Old', 'manual', false)`);
  await q(`INSERT INTO service_types (id, label, execution_type, requires_review, sort_order) VALUES ('xerox_print', 'Xerox', 'manual', false, 4)`);
});

after(async () => {
  if (skip) return;
  await core.pool.end();
});

async function person(ws: string, deleted = false): Promise<string> {
  return (await core.pool.query(
    `INSERT INTO profiles (workspace_id, name, data, deleted_at) VALUES ($1, 'Test person', '{"x":"made-up"}', $2) RETURNING id`,
    [ws, deleted ? new Date() : null],
  )).rows[0].id;
}
const jobCount = async () => Number((await core.pool.query('SELECT count(*) FROM jobs')).rows[0].count);

/** A row from before the fix: a job of WS naming OTHER_WS's person (written straight to the table). */
async function oldBadJob(): Promise<string> {
  const foreign = await person(OTHER_WS);
  return (await core.pool.query(
    `INSERT INTO jobs (workspace_id, user_id, profile_id, service_type) VALUES ($1, $2, $3, 'form_filling') RETURNING id`,
    [WS, USER, foreign],
  )).rows[0].id;
}

test('createJob refuses another cafe\'s person, a deleted person and an inactive service, and writes nothing', { skip }, async () => {
  const before = await jobCount();
  assert.deepEqual(await jobs.createJob(WS, USER, await person(OTHER_WS), 'form_filling'), { ok: false, code: 'person_not_found' });
  assert.deepEqual(await jobs.createJob(WS, USER, await person(WS, true), 'form_filling'), { ok: false, code: 'person_not_found' });
  assert.deepEqual(await jobs.createJob(WS, USER, await person(WS), 'old_service'), { ok: false, code: 'unknown_service' });
  assert.deepEqual(await jobs.createJob(WS, USER, 'not-a-uuid', 'form_filling'), { ok: false, code: 'invalid_arguments' });
  assert.deepEqual(await jobs.createJob(WS, USER, await person(WS), 'form_filling', { notes: 'x'.repeat(2001) }), { ok: false, code: 'notes_too_long' });
  assert.equal(await jobCount(), before);
});

test('createJob writes a job for the workspace\'s own person', { skip }, async () => {
  const p = await person(WS);
  const out = await jobs.createJob(WS, USER, p, 'form_filling', { notes: 'note' });
  assert.equal(out.ok, true);
  const row = (await core.pool.query('SELECT workspace_id, profile_id, status FROM jobs WHERE id = $1', [(out as any).job.id])).rows[0];
  assert.deepEqual(row, { workspace_id: WS, profile_id: p, status: 'queued' });
});

test('an old row naming another cafe\'s person is hidden from the list and is not found by dispatch', { skip }, async () => {
  const bad = await oldBadJob();
  const list = await jobs.listHubJobs(WS);
  assert.equal(list.some((j: any) => j.id === bad), false);
  assert.equal(await jobs.loadJobForDispatch(core.pool, WS, bad), null);
  // The other cafe can't reach it either: it is not their job.
  assert.equal(await jobs.loadJobForDispatch(core.pool, OTHER_WS, bad), null);
});

test('dispatch loads the workspace\'s own job with its person; another workspace gets nothing', { skip }, async () => {
  const p = await person(WS);
  const out: any = await jobs.createJob(WS, USER, p, 'form_filling');
  const job = await jobs.loadJobForDispatch(core.pool, WS, out.job.id);
  assert.equal(job.profile_id, p);
  assert.deepEqual(job.profile_data, { x: 'made-up' });
  assert.equal(await jobs.loadJobForDispatch(core.pool, OTHER_WS, out.job.id), null);
  assert.equal(await jobs.loadJobForDispatch(core.pool, WS, 'not-a-uuid'), null);
});

test('updateJobStatus is scoped to the workspace, returns the previous status and checks the session', { skip }, async () => {
  const out: any = await jobs.createJob(WS, USER, await person(WS), 'form_filling');
  const id = out.job.id;
  assert.deepEqual(await jobs.updateJobStatus(OTHER_WS, USER, id, 'cancelled'), { ok: false, code: 'job_not_found' });
  const otherSession = (await core.pool.query('INSERT INTO sessions (workspace_id) VALUES ($1) RETURNING id', [OTHER_WS])).rows[0].id;
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, id, 'in_progress', { sessionId: otherSession }), { ok: false, code: 'session_not_found' });
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, id, 'in_progress', { sessionId: 'nope' }), { ok: false, code: 'session_not_found' });
  const own = (await core.pool.query('INSERT INTO sessions (workspace_id) VALUES ($1) RETURNING id', [WS])).rows[0].id;
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, id, 'in_progress', { sessionId: own }), { ok: true, previousStatus: 'queued' });
  const row = (await core.pool.query('SELECT status, session_id FROM jobs WHERE id = $1', [id])).rows[0];
  assert.deepEqual(row, { status: 'in_progress', session_id: own });
});

async function job(service = 'form_filling', status = 'queued'): Promise<string> {
  const out: any = await jobs.createJob(WS, USER, await person(WS), service);
  if (status !== 'queued') await core.pool.query('UPDATE jobs SET status = $1 WHERE id = $2', [status, out.job.id]);
  return out.job.id;
}
const statusOf = async (id: string) => (await core.pool.query('SELECT status, notes FROM jobs WHERE id = $1', [id])).rows[0];

test('AI status changes: no start, no re-queue, no completing a reviewed service, terminal stays', { skip }, async () => {
  const q1 = await job();
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, q1, 'in_progress', { byAi: true }), { ok: false, code: 'transition_not_allowed', from: 'queued' });
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, q1, 'completed', { byAi: true }), { ok: false, code: 'review_required', from: 'queued' });
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, q1, 'needs_review', { byAi: true, notes: 'filled, check photo' }), { ok: true, previousStatus: 'queued' });
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, q1, 'completed', { byAi: true }), { ok: false, code: 'transition_not_allowed', from: 'needs_review' }, 'a person completes a reviewed job');
  const done = await job('form_filling', 'completed');
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, done, 'queued', { byAi: true }), { ok: false, code: 'transition_not_allowed', from: 'completed' }, 'no second dispatch');
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, done, 'cancelled', { byAi: true }), { ok: false, code: 'transition_not_allowed', from: 'completed' });
  const x = await job('xerox_print');
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, x, 'completed', { byAi: true }), { ok: true, previousStatus: 'queued' }, 'no review needed');
  assert.deepEqual(await jobs.updateJobStatus(OTHER_WS, USER, x, 'cancelled', { byAi: true }), { ok: false, code: 'job_not_found' });
  // A person (the Hub route) still decides freely.
  assert.deepEqual(await jobs.updateJobStatus(WS, USER, q1, 'completed'), { ok: true, previousStatus: 'needs_review' });
});

test('AI notes are added to the job\'s notes, not replacing them', { skip }, async () => {
  const id: string = ((await jobs.createJob(WS, USER, await person(WS), 'form_filling', { notes: 'from the counter' })) as any).job.id;
  await jobs.updateJobStatus(WS, USER, id, 'needs_review', { byAi: true, notes: 'from the AI' });
  assert.equal((await statusOf(id)).notes, 'from the counter\n---\nfrom the AI');
});

test('started_at is kept from the first start', { skip }, async () => {
  const id = await job();
  await jobs.updateJobStatus(WS, USER, id, 'in_progress');
  const first = (await core.pool.query('SELECT started_at FROM jobs WHERE id = $1', [id])).rows[0].started_at;
  await new Promise((r) => setTimeout(r, 20));
  await jobs.updateJobStatus(WS, USER, id, 'needs_review');
  await jobs.updateJobStatus(WS, USER, id, 'in_progress');
  const again = (await core.pool.query('SELECT started_at FROM jobs WHERE id = $1', [id])).rows[0].started_at;
  assert.equal(again.toISOString(), first.toISOString());
});

test('listJobs (the AI list) leaves out an old row naming another cafe\'s person', { skip }, async () => {
  const bad = await oldBadJob();
  const good = await job();
  const list = await jobs.listJobs(WS, { limit: 100 });
  assert.equal(list.some((j) => j.id === bad), false);
  assert.equal(list.some((j) => j.id === good), true);
  assert.deepEqual((await jobs.listServices()).map((s) => s.id), ['form_filling', 'xerox_print']);
});

test('migration 032: the database refuses a new row naming another cafe\'s person, old rows stay', { skip }, async () => {
  await oldBadJob(); // an existing bad row must not make the migration fail (NOT VALID)
  const sql = readFileSync(fileURLToPath(new URL('../../../apps/backend/migrations/032_jobs_person_in_workspace.sql', import.meta.url)), 'utf8');
  await core.pool.query(sql);
  await core.pool.query(sql); // runs twice without error
  const foreign = await person(OTHER_WS);
  await assert.rejects(
    core.pool.query(`INSERT INTO jobs (workspace_id, user_id, profile_id, service_type) VALUES ($1, $2, $3, 'form_filling')`, [WS, USER, foreign]),
    /jobs_profile_same_workspace/,
  );
  const own = await person(WS);
  await core.pool.query(`INSERT INTO jobs (workspace_id, user_id, profile_id, service_type) VALUES ($1, $2, $3, 'form_filling')`, [WS, USER, own]);
});
