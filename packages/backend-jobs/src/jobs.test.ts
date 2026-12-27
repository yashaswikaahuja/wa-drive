import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CREATE_JOB_HTTP } from './routes.js';
import { JOB_STATUSES } from './jobs.js';

// The job routes and functions keep every person inside the caller's workspace. Before, POST /jobs
// took any profile id and dispatch joined that profile without a workspace check, returning its
// saved values to another cafe. Source checks (like backend-drive's isolation test): the SQL that
// joins profiles must pin the person to the job's workspace.
const here = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(here, '..', 'src', f), 'utf8');

test('dispatch and the job list join the person only within the job workspace', () => {
  const routes = src('routes.ts');
  const joins = routes.match(/JOIN profiles p ON j\.profile_id = p\.id[^\n]*/g) || [];
  assert.equal(joins.length, 2, 'the list and dispatch');
  for (const j of joins) assert.match(j, /AND p\.workspace_id = j\.workspace_id/);
});

test('createJob checks the person is the workspace\'s before inserting', () => {
  const jobs = src('jobs.ts');
  const check = jobs.indexOf("SELECT 1 FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL");
  const insert = jobs.indexOf('INSERT INTO jobs');
  assert.ok(check > 0 && insert > check);
});

test('every job query in jobs.ts is scoped to a workspace', () => {
  const jobs = src('jobs.ts');
  for (const m of jobs.matchAll(/FROM jobs[^`]*/g)) {
    // listJobs builds its WHERE from an array that always starts with the workspace.
    if (m[0].includes('${where.join')) continue;
    assert.match(m[0], /workspace_id/, m[0].slice(0, 60));
  }
  assert.ok(jobs.includes("const where = ['j.workspace_id = $1'];"), 'listJobs always filters by workspace');
});

test('route answers and statuses', () => {
  assert.deepEqual(CREATE_JOB_HTTP, {
    invalid_arguments: [400, 'profileId and serviceType required'],
    person_not_found: [404, 'Person not found'],
    unknown_service: [400, 'Unknown service'],
  });
  assert.deepEqual([...JOB_STATUSES], ['queued', 'in_progress', 'needs_review', 'completed', 'cancelled']);
});
