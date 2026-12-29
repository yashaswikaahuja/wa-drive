/**
 * Shared pieces of the Hub tools: the call context, results and errors, argument checks and the
 * write gate. Every tool module (tools.ts, doc-tools.ts, ...) builds on these.
 */
import { APP_ORIGIN } from '@cybercontrol/backend-core';
import type { Operator, Query } from './auth.js';
import type { Category } from './grants.js';
import type { OperatorMcpSettings } from './store.js';
import type { HubServices } from './services.js';

export interface ToolContext {
  q: Query;
  op: Operator;
  /** Drive status as Settings shows it. */
  driveStatus: (workspaceId: string) => Promise<{ connected: boolean; revoked?: boolean }>;
  /** Field names whose values differ between a person's documents. */
  conflicts: (workspaceId: string, personId: string, phone: string, personKey: string) => Promise<Array<{ field: string; kind: string; closeSpelling?: boolean; values: Array<{ sources: Array<{ documentId: string }> }> }>>;
  /** Categories this MCP session may see in clear (active review grant). Empty = masked. */
  reveal: Set<Category>;
  settings: OperatorMcpSettings;
  /** One page of a workspace file (by its Google Drive id) as a JPEG (long side <= 1600 px, <= 1.5 MB). */
  viewFile: (workspaceId: string, fileId: string, mimeType: string | null, page: number) => Promise<{ data: Buffer; page: number; pages: number }>;
  /** Move files of one phone to a person of it, or to Unsorted (null): backend-customers moveFilesToPerson. */
  moveFiles?: (workspaceId: string, fileIds: string[], personId: string | null) => Promise<
    | { ok: true; moved: number; previous?: Array<{ fileId: string; personId: string | null; personSource: string | null }> }
    | { ok: false; code: string }>;
  /** Soft-delete a person with no files: backend-customers deleteEmptyPerson. */
  deletePerson?: (workspaceId: string, personId: string) => Promise<{ ok: true } | { ok: false; code: string; files?: number }>;
  /** The Hub work behind the write tools beyond move and delete, injected by the app (services.ts). */
  services?: HubServices;
  /** This session holds an approved file_changes grant and the writes switch is on. */
  changesApproved?: boolean;
  /** This session holds an approved customer_messages grant and the writes switch is on. */
  messagesApproved?: boolean;
  /** Ids and counts for this call's audit row (no values). Tools add to it. */
  auditDetails?: Record<string, unknown>;
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export class ToolError extends Error {
  /** extra: ids the caller needs to act on the refusal (e.g. name_taken's personId). Never values. */
  constructor(public code: string, public extra?: Record<string, string>) { super(code); }
}

export const ok = (data: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
});

export const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Hub link to a file, the same link as "Copy link" in the File Manager
 * (/app/files?file=<id>). The operator and the AI use it to point at the same file.
 */
export function fileLink(id: string, origin: string = APP_ORIGIN): string {
  return `${origin}/app/files?file=${encodeURIComponent(id)}`;
}

/**
 * A file id, or a Hub file link the operator pasted (any Hub host, path /app/files, ?file=<id>).
 * Only the id is used, and it is still looked up in this workspace only. Anything else is null.
 */
export function fileIdFrom(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (FILE_ID.test(s)) return s;
  if (s.length > 600 || !/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    const id = u.pathname.replace(/\/+$/, '') === '/app/files' ? u.searchParams.get('file') ?? '' : '';
    return FILE_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Firm filings (an operator move or a name match). Time pins ('nearby', 'only_person') are guesses. */
export const FIRM_SOURCES = new Set(['operator', 'name']);
/** The person a generated copy is filed to: only a firm filing carries over, with its source. */
export function firmFiling(rows: Array<{ person_id?: string | null; person_source?: string | null }>): { personId: string | null; personSource?: 'operator' | 'name' } {
  const people = new Set(rows.map((r) => r.person_id ?? null));
  const personId = people.size === 1 ? ([...people][0] as string | null) : null;
  if (!personId || !rows.every((r) => FIRM_SOURCES.has(String(r.person_source)))) return { personId: null };
  const sources = new Set(rows.map((r) => String(r.person_source)));
  return { personId, personSource: sources.size === 1 ? ([...sources][0] as 'operator' | 'name') : 'operator' };
}

export function argFileId(a: any): string {
  const v = fileIdFrom(a?.fileId);
  if (!v) throw new ToolError('invalid_arguments');
  return v;
}
export function argUuid(a: any, key: string, required = true): string | null {
  const v = a?.[key];
  if (v == null || v === '') { if (required) throw new ToolError('invalid_arguments'); return null; }
  if (!UUID.test(String(v))) throw new ToolError('invalid_arguments');
  return String(v);
}
export function argLimit(a: any, def: number, max: number): number {
  if (a?.limit == null) return def;
  const n = Number(a.limit);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ToolError('invalid_arguments');
  return n;
}
export function argDate(a: any, key: string): string | null {
  if (a?.[key] == null || a[key] === '') return null;
  const d = new Date(String(a[key]));
  if (Number.isNaN(d.getTime())) throw new ToolError('invalid_arguments');
  return d.toISOString();
}
export function argBool(a: any, key: string): boolean | null {
  if (a?.[key] == null) return null;
  if (typeof a[key] !== 'boolean') throw new ToolError('invalid_arguments');
  return a[key];
}

/**
 * A write needs the workspace's writes switch AND, for this AI session, an approved
 * file_changes grant: a person in the Hub decides before an AI changes anything, even when the
 * AI was steered by text in a document (ADR-0015 items 9-10, as amended).
 */
/** Messages to customers need the writes switch and this session's customer_messages grant. */
export function messagesAllowed(ctx: ToolContext) {
  if (!ctx.settings.writesEnabled) throw new ToolError('writes_disabled');
  if (!ctx.messagesApproved) throw new ToolError('messages_grant_required');
}

export function writesAllowed(ctx: ToolContext) {
  if (!ctx.settings.writesEnabled) throw new ToolError('writes_disabled');
  if (!ctx.changesApproved) throw new ToolError('changes_grant_required');
}

