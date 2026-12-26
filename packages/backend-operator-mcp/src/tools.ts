/**
 * Read-only Hub tools (contract docs/contracts/operator-mcp.md). Every query is scoped to the
 * caller's workspace. Results are masked: no review grants exist yet (ADR-0015 item 7 lands with
 * hub_view_file), so no clear customer value, no image and no model-written text leaves here.
 */
import { DOC_TYPES, DOC_TYPE_LABELS } from '@cybercontrol/backend-documents';
import type { Operator, Query } from './auth.js';
import { maskField, maskPhone, initials } from './mask.js';

export interface ToolContext {
  q: Query;
  op: Operator;
  /** Drive status as Settings shows it. */
  driveStatus: (workspaceId: string) => Promise<{ connected: boolean; revoked?: boolean }>;
  /** Field names whose values differ between a person's documents. */
  conflicts: (workspaceId: string, personId: string, phone: string, personKey: string) => Promise<Array<{ field: string; kind: string; closeSpelling?: boolean; values: Array<{ sources: Array<{ documentId: string }> }> }>>;
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export class ToolError extends Error {
  constructor(public code: string) { super(code); }
}

const ok = (data: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
});

const SEEDS = new Set<string>(DOC_TYPES as readonly string[]);
const SEED_LABELS = new Set<string>(Object.values(DOC_TYPE_LABELS));
const META_KEYS = new Set(['document_type', 'document_label', 'needs_type', 'qr']);

/** A tag the extraction wrote from a learned title is model text: not returned while masked. */
function safeTag(tag: unknown): string | null {
  if (tag == null) return null;
  const t = String(tag);
  return SEED_LABELS.has(t) || t === 'Needs type' ? t : 'learned';
}

function typeInfo(suggested: any) {
  const dt = suggested?.document_type;
  const raw = String((dt && typeof dt === 'object' ? dt.value : dt) || '');
  const conf = Number(dt?.confidence);
  return {
    // Learned type keys are model-written; only seed keys are returned while masked.
    documentType: !raw ? null : SEEDS.has(raw) ? raw : 'learned',
    confidence: Number.isFinite(conf) ? Math.round(conf * 100) / 100 : null,
    decision: typeof dt?.decision === 'string' ? dt.decision : null,
    needsType: suggested?.needs_type === true,
  };
}

function fieldEntries(suggested: any) {
  if (!suggested || typeof suggested !== 'object') return [];
  return Object.entries(suggested)
    .filter(([k, v]: [string, any]) => !META_KEYS.has(k) && v && typeof v === 'object' && String(v.value ?? '').trim() !== '');
}

function kindOf(mime: unknown): string {
  const m = String(mime || '');
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  return 'other';
}

function fileItem(r: any) {
  return {
    fileId: r.id,
    uploadedAt: r.uploaded_at instanceof Date ? r.uploaded_at.toISOString() : r.uploaded_at,
    source: r.source || 'whatsapp',
    kind: kindOf(r.mime_type),
    tag: safeTag(r.tag),
    ...typeInfo(r.suggested),
    personId: r.person_id || null,
    phone: r.customer_id ? maskPhone(r.customer_id) : null,
    fieldsRead: fieldEntries(r.suggested).length,
  };
}

// ── argument checks ─────────────────────────────────────────────────────────

const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function argFileId(a: any): string {
  const v = String(a?.fileId ?? '');
  if (!FILE_ID.test(v)) throw new ToolError('invalid_arguments');
  return v;
}
function argUuid(a: any, key: string, required = true): string | null {
  const v = a?.[key];
  if (v == null || v === '') { if (required) throw new ToolError('invalid_arguments'); return null; }
  if (!UUID.test(String(v))) throw new ToolError('invalid_arguments');
  return String(v);
}
function argLimit(a: any, def: number, max: number): number {
  if (a?.limit == null) return def;
  const n = Number(a.limit);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ToolError('invalid_arguments');
  return n;
}
function argDate(a: any, key: string): string | null {
  if (a?.[key] == null || a[key] === '') return null;
  const d = new Date(String(a[key]));
  if (Number.isNaN(d.getTime())) throw new ToolError('invalid_arguments');
  return d.toISOString();
}
function argBool(a: any, key: string): boolean | null {
  if (a?.[key] == null) return null;
  if (typeof a[key] !== 'boolean') throw new ToolError('invalid_arguments');
  return a[key];
}

/** Cursor = base64url of "<iso time>|<id>" of the last row returned. */
export function encodeCursor(at: unknown, id: string): string {
  const iso = at instanceof Date ? at.toISOString() : String(at);
  return Buffer.from(`${iso}|${id}`).toString('base64url');
}
export function decodeCursor(c: unknown): { at: string; id: string } | null {
  if (c == null || c === '') return null;
  const s = Buffer.from(String(c), 'base64url').toString('utf8');
  const i = s.lastIndexOf('|');
  if (i < 1) throw new ToolError('invalid_arguments');
  const at = s.slice(0, i);
  const id = s.slice(i + 1);
  if (Number.isNaN(new Date(at).getTime()) || !id || id.length > 128) throw new ToolError('invalid_arguments');
  return { at, id };
}

// ── tools ───────────────────────────────────────────────────────────────────

async function hubStatus(ctx: ToolContext): Promise<ToolResult> {
  const ws = ctx.op.workspaceId;
  const [wa, lastFile, jobs, drive] = await Promise.all([
    ctx.q(
      `SELECT phone, last_connected_at, disconnected_at FROM whatsapp_numbers
        WHERE workspace_id = $1 AND is_current ORDER BY last_connected_at DESC LIMIT 1`, [ws],
    ),
    ctx.q(`SELECT max(uploaded_at) AS at FROM drive_files WHERE workspace_id = $1 AND source = 'whatsapp'`, [ws]),
    ctx.q(
      `SELECT status, count(*)::int AS n FROM extraction_jobs
        WHERE workspace_id = $1 AND status IN ('pending','processing','failed') AND created_at > now() - interval '7 days'
        GROUP BY status`, [ws],
    ).catch(() => ({ rows: [] as any[] })),
    ctx.driveStatus(ws).catch(() => ({ connected: false, unknown: true } as any)),
  ]);
  const n = wa.rows[0];
  const iso = (v: any) => (v instanceof Date ? v.toISOString() : v ?? null);
  const disconnected = n?.disconnected_at && (!n.last_connected_at || new Date(n.disconnected_at) >= new Date(n.last_connected_at));
  const queue: Record<string, number> = { pending: 0, processing: 0, failed: 0 };
  for (const r of jobs.rows) queue[r.status] = Number(r.n);
  return ok({
    plan: ctx.op.plan,
    role: ctx.op.role,
    whatsapp: n
      ? { linked: true, linkedPhone: maskPhone(n.phone), state: disconnected ? 'offline' : 'online_last_known', lastConnectedAt: iso(n.last_connected_at), disconnectedAt: iso(n.disconnected_at) }
      : { linked: false },
    lastWhatsappFileAt: iso(lastFile.rows[0]?.at),
    drive,
    extractionQueue7d: queue,
    masked: true,
  });
}

async function listFiles(ctx: ToolContext, a: any): Promise<ToolResult> {
  const limit = argLimit(a, 25, 100);
  const where: string[] = ['f.workspace_id = $1'];
  const params: any[] = [ctx.op.workspaceId];
  const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  const since = argDate(a, 'since'); if (since) add('f.uploaded_at >= ?', since);
  const until = argDate(a, 'until'); if (until) add('f.uploaded_at < ?', until);
  if (a?.source != null) {
    const s = String(a.source);
    if (!/^[a-z-]{1,32}$/.test(s)) throw new ToolError('invalid_arguments');
    if (s === 'whatsapp') where.push(`coalesce(f.source, 'whatsapp') = 'whatsapp'`); else add('f.source = ?', s);
  }
  if (a?.tag != null) {
    const t = String(a.tag);
    if (!t || t.length > 64) throw new ToolError('invalid_arguments');
    add('f.tag = ?', t);
  }
  const needsType = argBool(a, 'needsType');
  if (needsType === true) where.push(`(f.tag IS NULL OR f.tag = 'Needs type' OR coalesce((c.suggested->>'needs_type')::boolean, false))`);
  if (needsType === false) where.push(`NOT (f.tag IS NULL OR f.tag = 'Needs type' OR coalesce((c.suggested->>'needs_type')::boolean, false))`);
  const personId = argUuid(a, 'personId', false); if (personId) add('f.person_id = ?', personId);
  if (argBool(a, 'unsorted') === true) where.push('f.person_id IS NULL');
  const cursor = decodeCursor(a?.cursor);
  if (cursor) {
    params.push(cursor.at, cursor.id);
    where.push(`(f.uploaded_at, f.id) < ($${params.length - 1}::timestamptz, $${params.length})`);
  }
  params.push(limit + 1);
  const { rows } = await ctx.q(
    `SELECT f.id, f.uploaded_at, f.source, f.mime_type, f.tag, f.person_id, f.customer_id, c.suggested
       FROM drive_files f LEFT JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
      WHERE ${where.join(' AND ')}
      ORDER BY f.uploaded_at DESC, f.id DESC
      LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return ok({
    items: page.map(fileItem),
    nextCursor: rows.length > limit && last ? encodeCursor(last.uploaded_at, last.id) : null,
    masked: true,
  });
}

async function getFile(ctx: ToolContext, a: any): Promise<ToolResult> {
  const fileId = argFileId(a);
  const { rows } = await ctx.q(
    `SELECT f.id, f.uploaded_at, f.source, f.mime_type, f.tag, f.person_id, f.customer_id, c.suggested
       FROM drive_files f LEFT JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
      WHERE f.workspace_id = $1 AND f.id = $2`,
    [ctx.op.workspaceId, fileId],
  );
  if (!rows.length) throw new ToolError('not_found');
  const r = rows[0];
  const job = await ctx.q(
    `SELECT status, attempts, last_error FROM extraction_jobs WHERE workspace_id = $1 AND file_id = $2`,
    [ctx.op.workspaceId, fileId],
  ).catch(() => ({ rows: [] as any[] }));
  const j = job.rows[0];
  const fields = fieldEntries(r.suggested).map(([key, v]: [string, any]) => ({
    key,
    ...maskField(key, v.value),
    confidence: Number.isFinite(Number(v.confidence)) ? Number(v.confidence) : null,
    needsReview: v.needsReview === true,
  }));
  const qr = r.suggested?.document_type?.qr?.status ?? null;
  return ok({
    ...fileItem(r),
    extracted: !!r.suggested,
    fields,
    qr,
    job: j ? { status: j.status, attempts: Number(j.attempts) || 0, lastErrorCode: errorCode(j.last_error) } : null,
    masked: true,
  });
}

/** A short fixed code for a stored error message (messages can carry paths and ids). */
export function errorCode(msg: unknown): string | null {
  if (msg == null || msg === '') return null;
  const m = String(msg);
  if (/Incorrect password/i.test(m)) return 'pdf_password';
  if (/pdftoppm/i.test(m)) return 'pdf_render_failed';
  if (/Vision AI unavailable|rate.?limit|429/i.test(m)) return 'vision_unavailable';
  if (/no Drive client|invalid_grant|Drive/i.test(m)) return 'drive_unavailable';
  if (/unavailable or deleted/i.test(m)) return 'file_missing';
  return 'other';
}

async function listPeople(ctx: ToolContext, a: any): Promise<ToolResult> {
  const limit = argLimit(a, 25, 100);
  const params: any[] = [ctx.op.workspaceId];
  const where = ['p.workspace_id = $1', 'p.deleted_at IS NULL'];
  if (a?.query != null && String(a.query).trim()) {
    const s = String(a.query).trim();
    if (s.length > 80) throw new ToolError('invalid_arguments');
    if (/^\d{4,}$/.test(s)) { params.push(`%${s}`); where.push(`p.primary_contact_phone LIKE $${params.length}`); }
    else { params.push(`%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`); where.push(`coalesce(p.display_label, p.name) ILIKE $${params.length}`); }
  }
  const cursor = decodeCursor(a?.cursor);
  if (cursor) { params.push(cursor.at, cursor.id); where.push(`(p.updated_at, p.id::text) < ($${params.length - 1}::timestamptz, $${params.length})`); }
  params.push(limit + 1);
  const { rows } = await ctx.q(
    `SELECT p.id, coalesce(p.display_label, p.name) AS name, p.primary_contact_phone AS phone, p.updated_at,
            (SELECT count(*)::int FROM drive_files f WHERE f.workspace_id = p.workspace_id AND f.person_id = p.id) AS files,
            (SELECT max(f.uploaded_at) FROM drive_files f WHERE f.workspace_id = p.workspace_id AND f.person_id = p.id) AS last_file_at
       FROM profiles p WHERE ${where.join(' AND ')}
      ORDER BY p.updated_at DESC, p.id DESC LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return ok({
    items: page.map((r: any) => ({
      personId: r.id,
      name: initials(r.name),
      phone: r.phone ? maskPhone(r.phone) : null,
      files: Number(r.files) || 0,
      lastFileAt: r.last_file_at instanceof Date ? r.last_file_at.toISOString() : r.last_file_at ?? null,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.updated_at, String(last.id)) : null,
    masked: true,
  });
}

async function getPerson(ctx: ToolContext, a: any): Promise<ToolResult> {
  const personId = argUuid(a, 'personId')!;
  const { rows } = await ctx.q(
    `SELECT id, coalesce(display_label, name) AS name, primary_contact_phone AS phone
       FROM profiles WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [ctx.op.workspaceId, personId],
  );
  if (!rows.length) throw new ToolError('not_found');
  const p = rows[0];
  const files = await ctx.q(
    `SELECT f.id, f.uploaded_at, f.source, f.mime_type, f.tag, f.person_id, f.customer_id, c.suggested
       FROM drive_files f LEFT JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
      WHERE f.workspace_id = $1 AND f.person_id = $2
      ORDER BY f.uploaded_at DESC LIMIT 200`,
    [ctx.op.workspaceId, personId],
  );
  const personKey = String(p.name || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '');
  let conflicts: any[] = [];
  try {
    conflicts = (await ctx.conflicts(ctx.op.workspaceId, personId, String(p.phone || ''), personKey)).map((c) => ({
      field: c.field,
      kind: c.kind,
      closeSpelling: c.closeSpelling === true,
      differentValues: c.values.length,
      documentIds: [...new Set(c.values.flatMap((v) => v.sources.map((s) => s.documentId)))],
    }));
  } catch { /* conflicts are a hint; the person still loads */ }
  return ok({
    personId: p.id,
    name: initials(p.name),
    phone: p.phone ? maskPhone(p.phone) : null,
    documents: files.rows.map(fileItem),
    conflicts,
    masked: true,
  });
}

async function recentActivity(ctx: ToolContext, a: any): Promise<ToolResult> {
  const limit = argLimit(a, 20, 50);
  const { rows } = await ctx.q(
    `SELECT action, created_at, actor_user_id, properties->>'fileId' AS file_id, properties->>'personId' AS person_id
       FROM activity_events WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [ctx.op.workspaceId, limit],
  );
  return ok({
    items: rows.map((r: any) => ({
      action: String(r.action).slice(0, 64),
      at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      byYou: r.actor_user_id === ctx.op.userId,
      fileId: r.file_id && FILE_ID.test(r.file_id) ? r.file_id : null,
      personId: r.person_id && UUID.test(r.person_id) ? r.person_id : null,
    })),
  });
}

// ── definitions ─────────────────────────────────────────────────────────────

const MASK_NOTE = 'Results are masked: ID numbers and phones show the last 4 digits, names show initials, other values show only their shape.';

export const TOOLS = [
  {
    name: 'hub_status',
    description: `CyberControl Hub: this cafe's WhatsApp link (last known), Google Drive connection, plan, your role and the document extraction queue. ${MASK_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext) => hubStatus(ctx),
  },
  {
    name: 'hub_list_files',
    description: `List received and uploaded files, newest first, with their tag, detected document type, confidence and whether they still need a type. Filter by date, source, tag, needsType, person or unsorted. ${MASK_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'string', description: 'ISO date or time, inclusive' },
        until: { type: 'string', description: 'ISO date or time, exclusive' },
        source: { type: 'string', description: 'whatsapp, manual-upload, photo-editor, printdoc, generated' },
        tag: { type: 'string' },
        needsType: { type: 'boolean' },
        personId: { type: 'string' },
        unsorted: { type: 'boolean', description: 'Only files not filed under a person' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        cursor: { type: 'string', description: 'nextCursor from the previous page' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => listFiles(ctx, a),
  },
  {
    name: 'hub_get_file',
    description: `One file: tag, detected type, confidence, decision, the fields that were read (masked), the Aadhaar QR result and the extraction job state. ${MASK_NOTE}`,
    inputSchema: { type: 'object', properties: { fileId: { type: 'string' } }, required: ['fileId'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => getFile(ctx, a),
  },
  {
    name: 'hub_list_people',
    description: `List people (customers) with their file counts, most recently changed first. query matches a name or the last digits of a phone. ${MASK_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        cursor: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => listPeople(ctx, a),
  },
  {
    name: 'hub_get_person',
    description: `One person: their documents (as in hub_list_files) and the fields whose values differ between documents (field names and document ids only). ${MASK_NOTE}`,
    inputSchema: { type: 'object', properties: { personId: { type: 'string' } }, required: ['personId'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => getPerson(ctx, a),
  },
  {
    name: 'hub_recent_activity',
    description: 'Recent workspace activity: action, time, whether you did it, and the file or person id. No values.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => recentActivity(ctx, a),
  },
] as const;

export type ToolName = typeof TOOLS[number]['name'];

/** Definitions as MCP returns them (no handler). */
export function toolDefinitions() {
  return TOOLS.map(({ run: _run, ...def }) => def);
}

export function findTool(name: unknown) {
  return TOOLS.find((t) => t.name === name) || null;
}

/** The file or person id a call is about, for the audit row. */
export function targetOf(args: any): string | null {
  const v = args?.fileId ?? args?.personId ?? null;
  if (v == null) return null;
  const s = String(v);
  return FILE_ID.test(s) || UUID.test(s) ? s : null;
}
