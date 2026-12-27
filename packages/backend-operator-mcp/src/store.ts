import type { Query } from './auth.js';

export interface OperatorMcpSettings {
  toolsEnabled: boolean;
  writesEnabled: boolean;
  reviewGrantsEnabled: boolean;
}

export const DEFAULT_SETTINGS: OperatorMcpSettings = {
  toolsEnabled: true,
  writesEnabled: true,
  reviewGrantsEnabled: false,
};

/** The workspace's switches; a missing row (or table) means the defaults. */
export async function getSettings(q: Query, workspaceId: string): Promise<OperatorMcpSettings> {
  try {
    const { rows } = await q(
      `SELECT tools_enabled, writes_enabled, review_grants_enabled FROM operator_mcp_settings WHERE workspace_id = $1`,
      [workspaceId],
    );
    if (!rows.length) return { ...DEFAULT_SETTINGS };
    return {
      toolsEnabled: rows[0].tools_enabled !== false,
      writesEnabled: rows[0].writes_enabled !== false,
      reviewGrantsEnabled: rows[0].review_grants_enabled === true,
    };
  } catch (e: any) {
    // Table not migrated yet: defaults. Any other failure: fail closed.
    if (e?.code === '42P01') return { ...DEFAULT_SETTINGS };
    throw e;
  }
}

export interface AuditRow {
  workspaceId: string;
  userId: string;
  mcpClientId: string;
  mcpSessionId: string;
  tool: string;
  targetId: string | null;
  outcome: string;
  durationMs: number;
  /** Ids and counts only (write tools: file ids, count, previous person per file). Never values. */
  details?: Record<string, unknown> | null;
}

/** Metadata only (ADR-0015 item 11). Never throws: a failed audit write must not fail the call. */
export async function writeAudit(q: Query, row: AuditRow): Promise<void> {
  const base = [row.workspaceId, row.userId, row.mcpClientId, row.mcpSessionId, row.tool.slice(0, 64),
    row.targetId ? row.targetId.slice(0, 128) : null, row.outcome.slice(0, 64), Math.round(row.durationMs)];
  try {
    await q(
      `INSERT INTO operator_mcp_audit (workspace_id, user_id, mcp_client_id, mcp_session_id, tool, target_id, outcome, duration_ms, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [...base, row.details ? JSON.stringify(row.details) : null],
    );
  } catch (e: any) {
    // Before migration 031 there is no details column: keep the row without them.
    if (e?.code === '42703') {
      try {
        await q(
          `INSERT INTO operator_mcp_audit (workspace_id, user_id, mcp_client_id, mcp_session_id, tool, target_id, outcome, duration_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          base,
        );
        return;
      } catch (e2: any) { e = e2; }
    }
    console.warn('[OperatorMcp] audit write failed:', e?.code || e?.message);
  }
}

export const AUDIT_KEEP_DAYS = 90;

/** Deletes audit rows older than 90 days. Never throws. */
export async function pruneAudit(q: Query): Promise<void> {
  try {
    await q(`DELETE FROM operator_mcp_audit WHERE created_at < now() - interval '${AUDIT_KEEP_DAYS} days'`);
  } catch (e: any) {
    if (e?.code !== '42P01') console.warn('[OperatorMcp] audit prune failed:', e?.code || e?.message);
  }
}
