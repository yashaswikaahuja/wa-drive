import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREATE_JOB_HTTP, UPDATE_JOB_HTTP } from './routes.js';
import { JOB_STATUSES, createJob } from './jobs.js';

// The database paths (another cafe's person, dispatch, scoping) are in jobs.integration.test.ts.

test('route answers and statuses', () => {
  assert.deepEqual(CREATE_JOB_HTTP, {
    invalid_arguments: [400, 'profileId and serviceType required'],
    notes_too_long: [400, 'Notes are too long'],
    person_not_found: [404, 'Person not found'],
    unknown_service: [400, 'Unknown service'],
  });
  assert.deepEqual(UPDATE_JOB_HTTP, {
    transition_not_allowed: [409, 'That status change is not allowed'],
    review_required: [409, 'A person must review this job first'],
    invalid_status: [400, 'Invalid status'],
    notes_too_long: [400, 'Notes are too long'],
    session_not_found: [400, 'Session not found'],
    job_not_found: [404, 'Job not found'],
  });
  assert.deepEqual([...JOB_STATUSES], ['queued', 'in_progress', 'needs_review', 'completed', 'cancelled']);
});

test('createJob refuses a malformed person id before any query', async () => {
  assert.deepEqual(await createJob('ws', 'u', 'not-a-uuid', 'form_filling'), { ok: false, code: 'invalid_arguments' });
  assert.deepEqual(await createJob('ws', 'u', undefined, 'form_filling'), { ok: false, code: 'invalid_arguments' });
  assert.deepEqual(await createJob('ws', 'u', '00000000-0000-4000-8000-000000000001', ''), { ok: false, code: 'invalid_arguments' });
});
