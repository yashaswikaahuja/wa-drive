/**
 * Jobs (the cafe's work queue) as functions: used by the /api/jobs routes and the Hub tools
 * hub_list_jobs / hub_create_job / hub_update_job (backend-operator-mcp, injected by apps/backend).
 * Every query is scoped to the workspace, and a job's person must be one of the workspace's.
 */
import { pool, auditLog } from '@cybercontrol/backend-core';

/** Statuses an operator (or AI) may set by hand; failed is set by a run's progress report. */
export const JOB_STATUSES = ['queued', 'in_progress', 'needs_review', 'completed', 'cancelled'] as const;
export const MAX_JOB_NOTES = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreateJobOutcome =
  | { ok: true; job: { id: string; status: string; created_at: Date } }
  | { ok: false; code: 'person_not_found' | 'unknown_service' | 'invalid_arguments' };

export async function createJob(
  ws: string, userId: string, profileId: unknown, serviceType: unknown, opts: { metadata?: unknown; notes?: unknown } = {},
): Promise<CreateJobOutcome> {
  const notes = opts.notes == null || opts.notes === '' ? null : String(opts.notes);
  if (typeof profileId !== 'string' || !UUID.test(profileId) || typeof serviceType !== 'string' || !serviceType) return { ok: false, code: 'invalid_arguments' };
  if (notes && notes.length > MAX_JOB_NOTES) return { ok: false, code: 'invalid_arguments' };
  // The person must be this cafe's: a job used to accept any profile id, and dispatch then
  // returned that profile's saved values.
  const person = await pool.query('SELECT 1 FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL', [profileId, ws]);
  if (!person.rowCount) return { ok: false, code: 'person_not_found' };
  const service = await pool.query('SELECT 1 FROM service_types WHERE id = $1 AND active = true', [serviceType]);
  if (!service.rowCount) return { ok: false, code: 'unknown_service' };
  const { rows } = await pool.query(
    'INSERT INTO jobs (workspace_id, user_id, profile_id, service_type, metadata, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status, created_at',
    [ws, userId, profileId, serviceType, opts.metadata ? JSON.stringify(opts.metadata) : null, notes],
  );
  await auditLog(ws, userId, 'job_create', 'job', rows[0].id, { serviceType, profileId });
  return { ok: true, job: rows[0] };
}

export type UpdateJobOutcome = { ok: true; previousStatus: string } | { ok: false; code: 'job_not_found' | 'invalid_status' | 'invalid_arguments' };

export async function updateJobStatus(
  ws: string, userId: string, jobId: string, status: unknown, opts: { notes?: unknown; sessionId?: unknown } = {},
): Promise<UpdateJobOutcome> {
  if (typeof status !== 'string' || !(JOB_STATUSES as readonly string[]).includes(status)) return { ok: false, code: 'invalid_status' };
  if (!UUID.test(String(jobId))) return { ok: false, code: 'job_not_found' };
  const notes = opts.notes ? String(opts.notes) : null;
  if (notes && notes.length > MAX_JOB_NOTES) return { ok: false, code: 'invalid_arguments' };
  const updates = ['status = $1', 'updated_at = now()'];
  const params: any[] = [status];
  let pi = 2;
  if (status === 'in_progress') updates.push('started_at = now()');
  if (status === 'completed' || status === 'cancelled') updates.push('completed_at = now()');
  if (notes) { updates.push(`notes = $${pi}`); params.push(notes); pi++; }
  if (opts.sessionId) { updates.push(`session_id = $${pi}`); params.push(opts.sessionId); pi++; }
  params.push(jobId, ws);
  // The status before the change, read in the same statement (what an undo would put back).
  const { rows } = await pool.query(
    `WITH old AS (SELECT id, status FROM jobs WHERE id = $${pi} AND workspace_id = $${pi + 1} FOR UPDATE)
     UPDATE jobs j SET ${updates.join(', ')} FROM old WHERE j.id = old.id RETURNING old.status AS previous`,
    params,
  );
  if (!rows.length) return { ok: false, code: 'job_not_found' };
  await auditLog(ws, userId, 'job_update', 'job', jobId, { status });
  return { ok: true, previousStatus: rows[0].previous };
}

export interface JobRow {
  id: string; status: string; serviceType: string; serviceLabel: string; personId: string;
  createdAt: Date; updatedAt: Date; startedAt: Date | null; completedAt: Date | null; hasNotes: boolean;
}

/** This workspace's jobs, newest first: ids, status and service only (no names, phones or notes). */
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
