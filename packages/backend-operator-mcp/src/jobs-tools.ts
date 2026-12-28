/**
 * Jobs tools: the cafe's work queue (Jobs page). Listing services and jobs is read-only; creating
 * a job and changing its status are write tools behind the file_changes gate. Results carry ids,
 * statuses and services, never customer names, phones or the notes' text.
 *
 * Not offered: dispatch (POST /api/jobs/:id/dispatch returns the person's saved values in clear,
 * for the extension; an AI fills portal forms with fill_pipeline instead). An AI does not start a
 * job or put it back in the queue either (backend-jobs AI_TRANSITIONS): it can mark one for review,
 * complete one whose service needs no review, or cancel one. Its notes are added to the job's.
 */
import { ToolError, ok, argUuid, argLimit, writesAllowed, type ToolContext, type ToolResult } from './kit.js';

/** The statuses an AI may set (backend-jobs AI_TRANSITIONS checks the step from the current one). */
const STATUSES = ['needs_review', 'completed', 'cancelled'];
const LIST_STATUSES = ['queued', 'in_progress', 'needs_review', 'completed', 'cancelled', 'failed'];
const MAX_NOTES = 2000;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ?? null);

function argNotes(a: any): string | null {
  if (a?.notes == null || a.notes === '') return null;
  if (typeof a.notes !== 'string' || a.notes.length > MAX_NOTES) throw new ToolError('invalid_arguments');
  return a.notes;
}

async function listServices(ctx: ToolContext): Promise<ToolResult> {
  const fn = ctx.services?.listServices;
  if (!fn) throw new ToolError('not_available');
  return ok({ services: await fn() });
}

async function listJobs(ctx: ToolContext, a: any): Promise<ToolResult> {
  const status = a?.status == null ? null : String(a.status);
  if (status && !LIST_STATUSES.includes(status)) throw new ToolError('invalid_arguments');
  const personId = argUuid(a, 'personId', false);
  const limit = argLimit(a, 25, 100);
  const fn = ctx.services?.listJobs;
  if (!fn) throw new ToolError('not_available');
  const jobs = await fn(ctx.op.workspaceId, { status, personId, limit });
  return ok({
    jobs: jobs.map((j) => ({
      jobId: j.id, status: j.status, serviceType: j.serviceType, serviceLabel: j.serviceLabel, personId: j.personId,
      createdAt: iso(j.createdAt), updatedAt: iso(j.updatedAt), startedAt: iso(j.startedAt), completedAt: iso(j.completedAt), hasNotes: j.hasNotes,
    })),
  });
}

async function createJob(ctx: ToolContext, a: any): Promise<ToolResult> {
  const personId = argUuid(a, 'personId', true)!;
  const serviceType = typeof a?.serviceType === 'string' && /^[a-z0-9_-]{1,50}$/.test(a.serviceType) ? a.serviceType : null;
  if (!serviceType) throw new ToolError('invalid_arguments');
  const notes = argNotes(a);
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { personId, serviceType, notesLength: notes?.length ?? 0 });
  writesAllowed(ctx);
  const fn = ctx.services?.createJob;
  if (!fn) throw new ToolError('not_available');
  const out = await fn(ctx.op.workspaceId, ctx.op.userId, personId, serviceType, notes);
  if (!out.ok) throw new ToolError(out.code);
  if (ctx.auditDetails) ctx.auditDetails.jobId = out.job.id;
  return ok({ jobId: out.job.id, status: out.job.status });
}

async function updateJob(ctx: ToolContext, a: any): Promise<ToolResult> {
  const jobId = argUuid(a, 'jobId', true)!;
  const status = typeof a?.status === 'string' && STATUSES.includes(a.status) ? a.status : null;
  if (!status) throw new ToolError('invalid_status');
  const notes = argNotes(a);
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { jobId, status, notesLength: notes?.length ?? 0 });
  writesAllowed(ctx);
  const fn = ctx.services?.updateJob;
  if (!fn) throw new ToolError('not_available');
  const out = await fn(ctx.op.workspaceId, ctx.op.userId, jobId, status, notes);
  if (!out.ok) {
    const from = (out as any).from;
    if (ctx.auditDetails && from) ctx.auditDetails.previousStatus = from;
    throw new ToolError(out.code, from ? { from } : undefined);
  }
  if (ctx.auditDetails) ctx.auditDetails.previousStatus = out.previousStatus;
  return ok({ jobId, status, previousStatus: out.previousStatus });
}

const GATE = "Needs this session's approved file_changes grant (hub_request_review) and the writes switch.";

export const JOBS_TOOLS = [
  {
    name: 'hub_list_services',
    description: 'The services a job can be for (form filling, document upload, xerox, ...): id, label, how it is carried out, and whether it needs documents or a review.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext) => listServices(ctx),
  },
  {
    name: 'hub_list_jobs',
    description: `The cafe's work queue, newest first: job id, status (${LIST_STATUSES.join(', ')}), service and personId. Filter by status or person. No names or notes text.`,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: LIST_STATUSES },
        personId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => listJobs(ctx, a),
  },
  {
    name: 'hub_create_job',
    description: `Add a job to the queue for a person and a service (hub_list_services), as on the Jobs page; it starts as queued. notes: what the customer asked for (no OTPs, passwords or card details). ${GATE} Errors: writes_disabled, changes_grant_required, person_not_found, unknown_service.`,
    inputSchema: {
      type: 'object',
      properties: { personId: { type: 'string' }, serviceType: { type: 'string' }, notes: { type: 'string', maxLength: MAX_NOTES } },
      required: ['personId', 'serviceType'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: (ctx: ToolContext, a: any) => createJob(ctx, a),
  },
  {
    name: 'hub_update_job',
    description: `Change a job's status, optionally adding notes (they are added to the job's notes, not replacing them). An AI can set: needs_review (a person must check the work; use it when a form is filled and waits for submission or checking), completed (only for a service without review, see hub_list_services; else review_required), cancelled. It cannot start a job (in_progress comes from dispatch) or put it back in the queue, and a completed or cancelled job stays so: transition_not_allowed, with from. ${GATE} Errors: writes_disabled, changes_grant_required, invalid_status, job_not_found, transition_not_allowed, review_required.`,
    inputSchema: {
      type: 'object',
      properties: { jobId: { type: 'string' }, status: { type: 'string', enum: STATUSES }, notes: { type: 'string', maxLength: MAX_NOTES } },
      required: ['jobId', 'status'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => updateJob(ctx, a),
  },
] as const;
