import { pool } from '@cybercontrol/backend-core';
import { checkDriveGrant, getDriveForWorkspace } from '@cybercontrol/backend-drive';
import { loadDocumentConflicts } from '@cybercontrol/backend-documents';
import { createOperatorMcpRouter } from './routes.js';
import { pruneAudit } from './store.js';

export { createOperatorMcpRouter } from './routes.js';
export { TOOLS, toolDefinitions } from './tools.js';
export * from './mask.js';

/** Drive status exactly as GET /api/drive/status reports it. */
async function driveStatus(workspaceId: string): Promise<{ connected: boolean; revoked?: boolean }> {
  const r = await pool.query(
    "SELECT key, value FROM workspace_secrets WHERE workspace_id=$1 AND key IN ('drive_refresh_token','drive_revoked_at')",
    [workspaceId],
  );
  const keys: Record<string, string> = {};
  r.rows.forEach((row: any) => (keys[row.key] = row.value));
  if (keys.drive_revoked_at) return { connected: false, revoked: true };
  if (keys.drive_refresh_token) {
    const grant = await checkDriveGrant(workspaceId, keys.drive_refresh_token);
    return grant === 'revoked' ? { connected: false, revoked: true } : { connected: true };
  }
  return { connected: !!(await getDriveForWorkspace(workspaceId)) };
}

/** The router mounted at /api/operator-mcp, wired to the Hub's pool and services. */
export default function operatorMcpRoutes() {
  const q = (sql: string, params?: any[]) => pool.query(sql, params);
  // Audit rows are kept 90 days: prune once a day (and shortly after boot).
  setTimeout(() => { void pruneAudit(q); }, 60_000).unref();
  setInterval(() => { void pruneAudit(q); }, 24 * 3600_000).unref();
  return createOperatorMcpRouter({
    q,
    driveStatus,
    conflicts: (ws, personId, phone, personKey) => loadDocumentConflicts(ws, personId, phone, personKey) as any,
  });
}
