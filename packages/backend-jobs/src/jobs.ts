/**
 * Jobs (the cafe's work queue) as functions, used by the /api/jobs routes and the Hub tools
 * hub_list_services / hub_list_jobs / hub_create_job / hub_update_job (backend-operator-mcp,
 * injected by apps/backend). Every query is scoped to
 * the workspace, and a job's person must be one of the workspace's: a job used to accept any
 * profile id, and dispatch then returned that profile's saved values to the other cafe.
 * Database guarantee: migration 032 adds the foreign key jobs (workspace_id, profile_id) ->
 * profiles (workspace_id, id), so a row naming another cafe's person can't be written at all.
 */
import { pool, auditLog } from '@cybercontrol/backend-core';

/**
 * Status changes an AI may make (updateJobStatus with byAi). It never starts a job (in_progress
 * is set by dispatch, which creates the run's session) and never puts one back in the queue (a
 * queued job can be dispatched again, which could submit a form twice). completed only for a
 * service without requires_review, and not from needs_review: a person checks those.
 */
export const AI_TRANSITIONS: Record<string, readonly string[]> = {
  queued: ['needs_review', 'completed', 'cancelled'],
  in_progress: ['needs_review', 'completed', 'cancelled'],
  needs_review: ['cancelled'],
  failed: ['cancelled'],
  completed: [],
  cancelled: [],
};
/** Notes an AI adds are appended to the job's notes, which keep at most this many characters. */
export const MAX_KEPT_NOTES = 8000;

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
  | { ok: false; code: 'job_not_found' | 'invalid_status' | 'notes_too_long' | 'session_not_found' | 'transition_not_allowed' | 'review_required'; from?: string };

/**
 * Change a job's status. The Hub route (a person) may set any status, as before. With byAi (the
 * Hub tools) only AI_TRANSITIONS apply, under the job's row lock: transition_not_allowed (with
 * from), review_required for completed on a requires_review service. An AI's notes are appended
 * (the earlier notes stay) and its change is marked viaAi in the Hub audit.
 * started_at is set on the first start only; completed_at on completed or cancelled.
 */
export async function updateJobStatus(
  ws: string, userId: string, jobId: string, status: unknown, opts: { notes?: unknown; sessionId?: unknown; byAi?: boolean } = {},
): Promise<UpdateJobOutcome> {
  if (opts.byAi) return updateJobStatusByAi(ws, userId, jobId, status, opts.notes);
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
  if (status === 'in_progress') updates.push('started_at = coalesce(started_at, now())');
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

async function updateJobStatusByAi(ws: string, userId: string, jobId: string, status: unknown, rawNotes: unknown): Promise<UpdateJobOutcome> {
  if (typeof status !== 'string' || !(JOB_STATUSES as readonly string[]).includes(status)) return { ok: false, code: 'invalid_status' };
  if (!UUID.test(String(jobId))) return { ok: false, code: 'job_not_found' };
  const notes = rawNotes ? String(rawNotes) : null;
  if (notes && notes.length > MAX_JOB_NOTES) return { ok: false, code: 'notes_too_long' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT j.status, coalesce(st.requires_review, true) AS requires_review, j.notes
         FROM jobs j JOIN service_types st ON st.id = j.service_type
        WHERE j.id = $1 AND j.workspace_id = $2 FOR UPDATE OF j`,
      [jobId, ws],
    );
    if (!rows.length) { await client.query('ROLLBACK'); return { ok: false, code: 'job_not_found' }; }
    const from = String(rows[0].status);
    if (!(AI_TRANSITIONS[from] || []).includes(status)) { await client.query('ROLLBACK'); return { ok: false, code: 'transition_not_allowed', from }; }
    if (status === 'completed' && rows[0].requires_review) { await client.query('ROLLBACK'); return { ok: false, code: 'review_required', from }; }
    const updates = ['status = $1', 'updated_at = now()'];
    const params: unknown[] = [status];
    if (status === 'completed' || status === 'cancelled') updates.push('completed_at = now()');
    if (notes) {
      const kept = rows[0].notes ? `${rows[0].notes}\n---\n${notes}` : notes;
      params.push(kept.slice(-MAX_KEPT_NOTES));
      updates.push(`notes = $${params.length}`);
    }
    params.push(jobId, ws);
    await client.query(`UPDATE jobs SET ${updates.join(', ')} WHERE id = $${params.length - 1} AND workspace_id = $${params.length}`, params);
    await client.query('COMMIT');
    await auditLog(ws, userId, 'job_update', 'job', jobId, { status, from, viaAi: true });
    return { ok: true, previousStatus: from };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export interface JobRow {
  id: string; status: string; serviceType: string; serviceLabel: string; personId: string;
  createdAt: Date; updatedAt: Date; startedAt: Date | null; completedAt: Date | null; hasNotes: boolean;
}

/** This workspace's jobs, newest first: ids, status and service only (no names, phones or notes).
 *  The person is joined within the job's workspace, so an old row naming another cafe's person is left out. */
export async function listJobs(ws: string, opts: { status?: string | null; personId?: string | null; limit?: number } = {}): Promise<JobRow[]> {
  const where = ['j.workspace_id = $1'];
  const params: any[] = [ws];
  if (opts.status) { params.push(opts.status); where.push(`j.status = $${params.length}`); }
  if (opts.personId) { params.push(opts.personId); where.push(`j.profile_id = $${params.length}`); }
  params.push(Math.min(Math.max(Number(opts.limit) || 25, 1), 100));
  const { rows } = await pool.query(
    `SELECT j.id, j.status, j.service_type, st.label AS service_label, j.profile_id, j.created_at, j.updated_at,
            j.started_at, j.completed_at, (coalesce(j.notes, '') <> '') AS has_notes
       FROM jobs j JOIN service_types st ON st.id = j.service_type
       JOIN profiles p ON p.id = j.profile_id AND p.workspace_id = j.workspace_id
      WHERE ${where.join(' AND ')}
      ORDER BY j.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map((r: any) => ({
    id: r.id, status: r.status, serviceType: r.service_type, serviceLabel: r.service_label, personId: r.profile_id,
    createdAt: r.created_at, updatedAt: r.updated_at, startedAt: r.started_at, completedAt: r.completed_at, hasNotes: r.has_notes,
  }));
}

/** The services a job can be for (GET /api/services). */
export async function listServices(): Promise<Array<{ id: string; label: string; executionType: string; requiresDocuments: boolean; requiresReview: boolean }>> {
  const { rows } = await pool.query(
    'SELECT id, label, execution_type, requires_documents, requires_review FROM service_types WHERE active = true ORDER BY sort_order',
  );
  return rows.map((r: any) => ({ id: r.id, label: r.label, executionType: r.execution_type, requiresDocuments: !!r.requires_documents, requiresReview: !!r.requires_review }));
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
