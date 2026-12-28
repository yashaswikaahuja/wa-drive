/**
 * Jobs (the cafe's work queue) as functions, used by the /api/jobs routes. Every query is scoped to
 * the workspace, and a job's person must be one of the workspace's: a job used to accept any
 * profile id, and dispatch then returned that profile's saved values to the other cafe.
 * Database guarantee: migration 032 adds the foreign key jobs (workspace_id, profile_id) ->
 * profiles (workspace_id, id), so a row naming another cafe's person can't be written at all.
 */
import { pool, auditLog } from '@cybercontrol/backend-core';

/** Statuses an operator may set by hand; failed is set by a run's progress report. */
export const JOB_STATUSES = ['queued', 'in_progress', 'needs_review', 'completed', 'cancelled'] as const;
export const MAX_JOB_NOTES = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

export type CreateJobOutcome =
  | { ok: true; job: { id: string; status: string; created_at: Date } }
  | { ok: false; code: 'person_not_found' | 'unknown_service' | 'invalid_arguments' | 'notes_too_long' };

export async function createJob(
  ws: string, userId: string, profileId: unknown, serviceType: unknown, opts: { metadata?: unknown; notes?: unknown } = {},
): Promise<CreateJobOutcome> {
  if (typeof profileId !== 'string' || !UUID.test(profileId) || typeof serviceType !== 'string' || !serviceType) return { ok: false, code: 'invalid_arguments' };
  const notes = opts.notes == null || opts.notes === '' ? null : String(opts.notes);
  if (notes && notes.length > MAX_JOB_NOTES) return { ok: false, code: 'notes_too_long' };
  const service = await pool.query('SELECT 1 FROM service_types WHERE id = $1 AND active = true', [serviceType]);
  if (!service.rowCount) return { ok: false, code: 'unknown_service' };
  // The person check and the insert are one statement: no row is written unless the person is an
  // active person of this workspace at that moment.
  const { rows } = await pool.query(
    `INSERT INTO jobs (workspace_id, user_id, profile_id, service_type, metadata, notes)
     SELECT $1, $2, p.id, $4, $5, $6 FROM profiles p WHERE p.id = $3 AND p.workspace_id = $1 AND p.deleted_at IS NULL
     RETURNING id, status, created_at`,
    [ws, userId, profileId, serviceType, opts.metadata ? JSON.stringify(opts.metadata) : null, notes],
  );
  if (!rows.length) return { ok: false, code: 'person_not_found' };
  await auditLog(ws, userId, 'job_create', 'job', rows[0].id, { serviceType, profileId });
  return { ok: true, job: rows[0] };
}

export type UpdateJobOutcome =
  | { ok: true; previousStatus: string }
  | { ok: false; code: 'job_not_found' | 'invalid_status' | 'notes_too_long' | 'session_not_found' };

export async function updateJobStatus(
  ws: string, userId: string, jobId: string, status: unknown, opts: { notes?: unknown; sessionId?: unknown } = {},
): Promise<UpdateJobOutcome> {
  if (typeof status !== 'string' || !(JOB_STATUSES as readonly string[]).includes(status)) return { ok: false, code: 'invalid_status' };
  if (!UUID.test(String(jobId))) return { ok: false, code: 'job_not_found' };
  const notes = opts.notes ? String(opts.notes) : null;
  if (notes && notes.length > MAX_JOB_NOTES) return { ok: false, code: 'notes_too_long' };
  const sessionId = opts.sessionId == null || opts.sessionId === '' ? null : String(opts.sessionId);
  // A session id must be one of this workspace's runs (it used to be written unchecked, and a
  // non-UUID value was a 500).
  if (sessionId) {
    if (!UUID.test(sessionId)) return { ok: false, code: 'session_not_found' };
    const s = await pool.query('SELECT 1 FROM sessions WHERE id = $1 AND workspace_id = $2', [sessionId, ws]);
    if (!s.rowCount) return { ok: false, code: 'session_not_found' };
  }
  const updates = ['status = $1', 'updated_at = now()'];
  const params: unknown[] = [status];
  let pi = 2;
  if (status === 'in_progress') updates.push('started_at = now()');
  if (status === 'completed' || status === 'cancelled') updates.push('completed_at = now()');
  if (notes) { updates.push(`notes = $${pi}`); params.push(notes); pi++; }
  if (sessionId) { updates.push(`session_id = $${pi}`); params.push(sessionId); pi++; }
  params.push(jobId, ws);
  // The status before the change, read in the same statement under the row lock.
  const { rows } = await pool.query(
    `WITH old AS (SELECT id, status FROM jobs WHERE id = $${pi} AND workspace_id = $${pi + 1} FOR UPDATE)
     UPDATE jobs j SET ${updates.join(', ')} FROM old WHERE j.id = old.id RETURNING old.status AS previous`,
    params,
  );
  if (!rows.length) return { ok: false, code: 'job_not_found' };
  await auditLog(ws, userId, 'job_update', 'job', jobId, { status });
  return { ok: true, previousStatus: rows[0].previous };
}

/** GET /api/jobs: the Hub's job list, with the person's name and phone, newest first (100). */
export async function listHubJobs(ws: string, status?: string | null): Promise<any[]> {
  const params: unknown[] = [ws];
  let q = `SELECT j.id, j.status, j.service_type, j.metadata, j.notes, j.started_at, j.completed_at, j.created_at, j.updated_at,
                  p.name as customer_name, p.primary_contact_phone as customer_phone, st.label as service_label, st.icon as service_icon
             FROM jobs j JOIN profiles p ON j.profile_id = p.id AND p.workspace_id = j.workspace_id
             JOIN service_types st ON j.service_type = st.id
            WHERE j.workspace_id = $1`;
  if (status) { q += ' AND j.status = $2'; params.push(status); }
  q += ' ORDER BY j.created_at DESC LIMIT 100';
  return (await pool.query(q, params)).rows;
}

/** The job and its person for dispatch (inside the caller's transaction), or null. The person
 * must be in the job's workspace: this read returns the person's saved values. */
export async function loadJobForDispatch(db: Queryable, ws: string, jobId: string): Promise<any | null> {
  if (!UUID.test(String(jobId))) return null;
  const { rows } = await db.query(
    `SELECT j.id, j.status, j.metadata, j.service_type,
            p.id as profile_id, p.name as profile_name, p.data as profile_data, p.primary_contact_phone,
            st.label as service_label, st.execution_type, st.requires_extension, st.config as service_config
       FROM jobs j JOIN profiles p ON j.profile_id = p.id AND p.workspace_id = j.workspace_id
       JOIN service_types st ON j.service_type = st.id
      WHERE j.id = $1 AND j.workspace_id = $2
      FOR UPDATE OF j`,
    [jobId, ws],
  );
  return rows[0] ?? null;
}
