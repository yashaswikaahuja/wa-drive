import { Router, type Router as ExpressRouter } from 'express';
import { pool, auditLog, authMiddleware } from '@cybercontrol/backend-core';
import { getIO } from '@cybercontrol/backend-realtime';
import { createJob, updateJobStatus, listHubJobs, loadJobForDispatch, type UpdateJobOutcome } from './jobs.js';

const router: ExpressRouter = Router();

// POST /api/jobs (createJob: the person must be this cafe's)
router.post('/', authMiddleware, async (req: any, res) => {
  const { profileId, serviceType, metadata, notes } = req.body;
  try {
    const out = await createJob(req.user.workspaceId, req.user.userId, profileId, serviceType, { metadata, notes });
    if (!out.ok) {
      const [status, error] = CREATE_JOB_HTTP[out.code];
      return res.status(status).json({ error });
    }
    res.json({ ok: true, job: out.job });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/** POST /api/jobs refusals. person_not_found and unknown_service are new: both used to be accepted or a 500. */
export const CREATE_JOB_HTTP: Record<'person_not_found' | 'unknown_service' | 'invalid_arguments' | 'notes_too_long', [number, string]> = {
  invalid_arguments: [400, 'profileId and serviceType required'],
  notes_too_long: [400, 'Notes are too long'],
  person_not_found: [404, 'Person not found'],
  unknown_service: [400, 'Unknown service'],
};

/** PATCH /api/jobs/:id refusals. session_not_found is new: the session id used to be written unchecked. */
export const UPDATE_JOB_HTTP: Record<Exclude<UpdateJobOutcome, { ok: true }>['code'], [number, string]> = {
  // Only the AI path (byAi) answers these two; listed so the table covers every code.
  transition_not_allowed: [409, 'That status change is not allowed'],
  review_required: [409, 'A person must review this job first'],
  invalid_status: [400, 'Invalid status'],
  notes_too_long: [400, 'Notes are too long'],
  session_not_found: [400, 'Session not found'],
  job_not_found: [404, 'Job not found'],
};

// GET /api/jobs (listHubJobs: the person is joined within the job's workspace)
router.get('/', authMiddleware, async (req: any, res) => {
  const status = req.query.status as string | undefined;
  try {
    res.json(await listHubJobs(req.user.workspaceId, status));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/jobs/:id (updateJobStatus)
router.patch('/:id', authMiddleware, async (req: any, res) => {
  const { status, notes, sessionId } = req.body;
  if (!status) return res.status(400).json({ error: 'status required' });
  try {
    const out = await updateJobStatus(req.user.workspaceId, req.user.userId, req.params.id, status, { notes, sessionId });
    if (!out.ok) {
      const [code, error] = UPDATE_JOB_HTTP[out.code];
      return res.status(code).json({ error });
    }
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// POST /api/jobs/:id/dispatch
router.post('/:id/dispatch', authMiddleware, async (req: any, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const job = await loadJobForDispatch(client, req.user.workspaceId, req.params.id);
    if (!job) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Job not found' }); }
    if (job.status !== 'queued' && job.status !== 'failed') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Job is ${job.status}, cannot dispatch` });
    }
    const sessionResult = await client.query(`
      INSERT INTO sessions (workspace_id, user_id, profile_id, hostname, runtime_version, schema_version, total_filled, total_failed, records)
      VALUES ($1,$2,$3,$4,$5,'1.0',0,0,'[]'::jsonb) RETURNING id
    `, [req.user.workspaceId, req.user.userId, job.profile_id, job.metadata?.hostname || '', '5.30']);
    const sessionId = sessionResult.rows[0].id;
    await client.query("UPDATE jobs SET status = 'in_progress', session_id = $1, started_at = now(), updated_at = now() WHERE id = $2 AND workspace_id = $3", [sessionId, job.id, req.user.workspaceId]);
    await client.query('COMMIT');
    await auditLog(req.user.workspaceId, req.user.userId, 'job_dispatch', 'job', job.id, { sessionId });
    const payload = {
      jobId: job.id, sessionId, serviceType: job.service_type, executionType: job.execution_type,
      requiresExtension: job.requires_extension, profile: job.profile_data || {},
      profileName: job.profile_name, profilePhone: job.primary_contact_phone,
      serviceLabel: job.service_label, metadata: job.metadata || {},
      formUrl: job.metadata?.formUrl || null,
    };
    const io = getIO();
    // Only this cafe's sockets; a global emit told every cafe about every job.
    io.to(req.user.workspaceId).emit(`job:${job.id}:dispatched`, { jobId: job.id, sessionId, status: 'in_progress' });
    res.json({ ok: true, dispatch: payload });
  } catch (e: any) { await client.query('ROLLBACK'); res.status(500).json({ error: e.message }); }
  finally { client.release(); }
});

// PATCH /api/jobs/:id/progress
router.patch('/:id/progress', authMiddleware, async (req: any, res) => {
  const { sessionId, totalFilled, totalFailed, records, currentField, status, failReason } = req.body;
  try {
    const { rows } = await pool.query("SELECT id, status FROM jobs WHERE id = $1 AND workspace_id = $2", [req.params.id, req.user.workspaceId]);
    if (!rows.length) return res.status(404).json({ error: 'Job not found' });
    if (sessionId && (totalFilled !== undefined || records)) {
      const updates: string[] = [];
      const params: any[] = [];
      let pi = 1;
      if (totalFilled !== undefined) { updates.push(`total_filled = $${pi}`); params.push(totalFilled); pi++; }
      if (totalFailed !== undefined) { updates.push(`total_failed = $${pi}`); params.push(totalFailed); pi++; }
      if (records) { updates.push(`records = $${pi}::jsonb`); params.push(JSON.stringify(records)); pi++; }
      if (updates.length) {
        params.push(sessionId, req.user.workspaceId);
        await pool.query(`UPDATE sessions SET ${updates.join(', ')} WHERE id = $${pi} AND workspace_id = $${pi + 1}`, params);
      }
    }
    if (status) {
      const VALID = ['in_progress', 'needs_review', 'completed', 'failed'];
      if (!VALID.includes(status)) return res.status(400).json({ error: 'Invalid status' });
      const updates = ['status = $1', 'updated_at = now()'];
      const params: any[] = [status];
      let pi = 2;
      if (status === 'completed' || status === 'failed') updates.push('completed_at = now()');
      if (failReason) { updates.push(`notes = $${pi}`); params.push(failReason); pi++; }
      params.push(req.params.id, req.user.workspaceId);
      await pool.query(`UPDATE jobs SET ${updates.join(', ')} WHERE id = $${pi} AND workspace_id = $${pi + 1}`, params);
    }
    const io = getIO();
    io.to(req.user.workspaceId).emit(`job:${req.params.id}:progress`, { jobId: req.params.id, totalFilled, totalFailed, currentField, status });
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

export default router;
