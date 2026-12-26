import jwt from 'jsonwebtoken';
import { secretsMatch } from '@cybercontrol/backend-core';

/** A query function (pg Pool.query shape), injected so tests need no database. */
export type Query = (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }>;

export interface Caller {
  userId: string;
  workspaceId: string;
  mcpClientId: string;
  mcpClientName: string;
  mcpSessionId: string;
}

export interface Operator extends Caller {
  /** From the database, not from the token. */
  role: string;
  plan: string;
}

/**
 * Both credentials of the contract: the service secret (only extension-service has it) and an
 * MCP access token (an MCP session's JWT). A plain Hub login token has no MCP claims and is
 * refused here, as purpose tokens are; every other Hub route keeps refusing MCP tokens.
 */
export function verifyCaller(
  headers: Record<string, unknown>,
  serviceSecret: string,
  jwtSecret: string,
): { ok: true; caller: Caller } | { ok: false } {
  const rawSecret = headers['x-operator-mcp-secret'];
  const given = Array.isArray(rawSecret) ? rawSecret[0] : rawSecret;
  if (!secretsMatch(given, serviceSecret)) return { ok: false };
  const auth = String(headers['authorization'] || '');
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return { ok: false };
  try {
    const d: any = jwt.verify(m[1]!, jwtSecret);
    if (!d || d.purpose) return { ok: false };
    const str = (v: unknown) => (typeof v === 'string' && v ? v : '');
    const caller: Caller = {
      userId: str(d.userId),
      workspaceId: str(d.workspaceId),
      mcpClientId: str(d.mcpClientId),
      mcpClientName: str(d.mcpClientName).slice(0, 120) || 'MCP client',
      mcpSessionId: str(d.mcpSessionId),
    };
    if (!caller.userId || !caller.workspaceId || !caller.mcpClientId || !caller.mcpSessionId) return { ok: false };
    return { ok: true, caller };
  } catch {
    return { ok: false };
  }
}

/** The caller, re-read: active user of that workspace, workspace not deleted. Null otherwise. */
export async function loadOperator(q: Query, caller: Caller): Promise<Operator | null> {
  const { rows } = await q(
    `SELECT u.role, coalesce(w.plan, 'free') AS plan
       FROM users u JOIN workspaces w ON w.id = u.workspace_id
      WHERE u.id = $1 AND u.workspace_id = $2
        AND u.deleted_at IS NULL AND w.deleted_at IS NULL
        AND coalesce(u.status, 'active') = 'active'`,
    [caller.userId, caller.workspaceId],
  );
  if (!rows.length) return null;
  // Logging out of the Hub revokes all of the user's login sessions, the MCP session's own
  // refresh token included. A still-valid 15-minute MCP token must stop working then too.
  const live = await q(
    `SELECT 1 FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() LIMIT 1`,
    [caller.userId],
  );
  if (!live.rows.length) return null;
  return { ...caller, role: String(rows[0].role || 'operator'), plan: String(rows[0].plan) };
}
