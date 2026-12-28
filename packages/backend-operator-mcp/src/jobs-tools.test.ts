import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createOperatorMcpRouter } from './routes.js';

// Jobs tools: services and jobs (read), create and update (write, file_changes gate), scoped to
// the caller's workspace; the audit keeps ids, status and lengths, never the notes text.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const JOB = '55555555-5555-5555-5555-555555555555';

let writesEnabled = true;
let grantCategories: string[] = ['file_changes'];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  throw new Error('unexpected SQL: ' + sql);
}

const calls: any[][] = [];
let createAnswer: any = null;
let updateAnswer: any = null;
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
      listServices: async () => [{ id: 'form_fill', label: 'Form filling', executionType: 'form_filling', requiresDocuments: true, requiresReview: true }],
      listJobs: async (ws, opts) => { calls.push(['list', ws, opts]); return [{ id: JOB, status: 'queued', serviceType: 'form_fill', serviceLabel: 'Form filling', personId: P1, createdAt: new Date('2026-12-27T00:00:00Z'), updatedAt: new Date('2026-12-27T00:00:00Z'), startedAt: null, completedAt: null, hasNotes: true }]; },
      createJob: async (...a) => { calls.push(['create', ...a]); return createAnswer ?? { ok: true, job: { id: JOB, status: 'queued' } }; },
      updateJob: async (...a) => { calls.push(['update', ...a]); return updateAnswer ?? (a[2] === JOB ? { ok: true, previousStatus: 'queued' } : { ok: false, code: 'job_not_found' }); },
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
let session = 'job-0';
const reset = () => { calls.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; createAnswer = null; updateAnswer = null; session = `job-${++sessionN}`; };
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
const lastDetails = (tool: string) => { const row = [...audits].reverse().find((a) => a[4] === tool); return row?.[8] ? JSON.parse(row[8]) : null; };

test('hub_list_services and hub_list_jobs: ids and statuses, in the caller workspace', async () => {
  reset();
  assert.equal((await call('hub_list_services', {})).services[0].id, 'form_fill');
  const d = await call('hub_list_jobs', { status: 'queued', personId: P1 });
  assert.deepEqual(calls, [['list', WS, { status: 'queued', personId: P1, limit: 25 }]]);
  assert.deepEqual(d.jobs[0], { jobId: JOB, status: 'queued', serviceType: 'form_fill', serviceLabel: 'Form filling', personId: P1, createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z', startedAt: null, completedAt: null, hasNotes: true });
  assert.deepEqual(await call('hub_list_jobs', { status: 'done' }), { error: 'invalid_arguments' });
});

test('hub_create_job: as the caller; refusals passed through; the audit keeps no notes text', async () => {
  reset();
  assert.deepEqual(await call('hub_create_job', { personId: P1, serviceType: 'form_fill', notes: 'Railway form, group D' }), { jobId: JOB, status: 'queued' });
  assert.deepEqual(calls, [['create', WS, USER, P1, 'form_fill', 'Railway form, group D']]);
  assert.deepEqual(lastDetails('hub_create_job'), { personId: P1, serviceType: 'form_fill', notesLength: 21, jobId: JOB });
  assert.equal(JSON.stringify(audits).includes('Railway'), false);
  reset();
  createAnswer = { ok: false, code: 'person_not_found' };
  assert.deepEqual(await call('hub_create_job', { personId: P1, serviceType: 'form_fill' }), { error: 'person_not_found' });
  assert.deepEqual(await call('hub_create_job', { personId: P1, serviceType: 'Bad Service!' }), { error: 'invalid_arguments' });
});

test('hub_update_job: status with the previous one; unknown job and bad status', async () => {
  reset();
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'completed' }), { jobId: JOB, status: 'completed', previousStatus: 'queued' });
  assert.deepEqual(lastDetails('hub_update_job'), { jobId: JOB, status: 'completed', notesLength: 0, previousStatus: 'queued' });
  assert.deepEqual(await call('hub_update_job', { jobId: '99999999-9999-9999-9999-999999999999', status: 'completed' }), { error: 'job_not_found' });
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'failed' }), { error: 'invalid_status' }, 'failed comes from a run, not by hand');
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'in_progress' }), { error: 'invalid_status' }, 'only dispatch starts a job');
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'queued' }), { error: 'invalid_status' }, 'no re-queue (a second dispatch)');
});

test('creating and updating jobs need the writes switch and file_changes; listing does not', async () => {
  for (const [setup, code] of [[() => { writesEnabled = false; }, 'writes_disabled'], [() => { grantCategories = []; }, 'changes_grant_required']] as const) {
    reset();
    setup();
    assert.deepEqual(await call('hub_create_job', { personId: P1, serviceType: 'form_fill' }), { error: code });
    assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'completed' }), { error: code });
    assert.equal(calls.filter((c) => c[0] !== 'list').length, 0);
    assert.equal((await call('hub_list_jobs', {})).jobs.length, 1);
  }
});

test('hub_update_job: backend-jobs refusals come back with the current status', async () => {
  reset();
  updateAnswer = { ok: false, code: 'review_required', from: 'in_progress' };
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'completed' }), { error: 'review_required', from: 'in_progress' });
  assert.equal(lastDetails('hub_update_job').previousStatus, 'in_progress');
  updateAnswer = { ok: false, code: 'transition_not_allowed', from: 'completed' };
  assert.deepEqual(await call('hub_update_job', { jobId: JOB, status: 'cancelled' }), { error: 'transition_not_allowed', from: 'completed' });
});
