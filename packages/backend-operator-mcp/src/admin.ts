/**
 * Settings -> AI apps, for the Hub web app (normal Hub login; MCP tokens are refused by
 * authMiddleware). Mounted at /api/ai-apps.
 *
 *   GET  /settings                  any user: the workspace switches
 *   PUT  /settings                  admin: { toolsEnabled?, writesEnabled?, reviewGrantsEnabled? }
 *   GET  /reviews                   any user: pending and recent review grants of the workspace
 *   POST /reviews/:id/approve       the requester or an admin; needs reviewGrantsEnabled. A request
 *                                   for customer_messages only an admin (messages can't be recalled)
 *   POST /reviews/:id/deny          the requester or an admin
 *   POST /reviews/:id/revoke        the requester or an admin
 *   GET  /activity?limit=           any user: audit rows (tool, outcome, target id, time)
 */
import express, { Router } from 'express';
import type { Query } from './auth.js';
import { getSettings } from './store.js';
import { MESSAGES } from './grants.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: any) => (v instanceof Date ? v.toISOString() : v ?? null);

export function createAiAppsRouter(deps: { q: Query; auth: express.RequestHandler }): Router {
  const { q } = deps;
  const router = Router();
  router.use(express.json({ limit: '16kb' }));
  router.use(deps.auth);

  const userOf = (req: any) => ({ userId: String(req.user?.userId || ''), workspaceId: String(req.user?.workspaceId || '') });

  /** Role from the database, not the token. */
  async function isAdmin(workspaceId: string, userId: string) {
    const { rows } = await q(
      `SELECT role FROM users WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND coalesce(status, 'active') = 'active'`,
      [userId, workspaceId],
    );
    return rows[0]?.role === 'admin';
  }

  const wrap = (fn: (req: any, res: any) => Promise<any>) => (req: any, res: any) =>
    fn(req, res).catch((e: any) => {
      console.warn('[AiApps] failed:', e?.code || e?.message);
      res.status(500).json({ error: 'hub_error' });
    });

  router.get('/settings', wrap(async (req, res) => {
    const { workspaceId } = userOf(req);
    res.json(await getSettings(q, workspaceId));
  }));

  router.put('/settings', wrap(async (req, res) => {
    const { workspaceId, userId } = userOf(req);
    if (!(await isAdmin(workspaceId, userId))) return res.status(403).json({ error: 'admin_only' });
    const body = req.body || {};
    const keys = ['toolsEnabled', 'writesEnabled', 'reviewGrantsEnabled'] as const;
    if (keys.some((k) => body[k] !== undefined && typeof body[k] !== 'boolean') || !keys.some((k) => typeof body[k] === 'boolean')) {
      return res.status(400).json({ error: 'boolean_switches_required' });
    }
    // Only the submitted switches are written, in one statement, so two admins changing different
    // switches at the same time cannot undo each other. A null parameter keeps the stored value
    // (or the default for a new row).
    const val = (k: typeof keys[number]) => (typeof body[k] === 'boolean' ? body[k] : null);
    const { rows } = await q(
      `INSERT INTO operator_mcp_settings (workspace_id, tools_enabled, writes_enabled, review_grants_enabled, updated_by, updated_at)
       VALUES ($1, coalesce($2::boolean, true), coalesce($3::boolean, true), coalesce($4::boolean, false), $5, now())
       ON CONFLICT (workspace_id) DO UPDATE SET
         tools_enabled = coalesce($2::boolean, operator_mcp_settings.tools_enabled),
         writes_enabled = coalesce($3::boolean, operator_mcp_settings.writes_enabled),
         review_grants_enabled = coalesce($4::boolean, operator_mcp_settings.review_grants_enabled),
         updated_by = $5, updated_at = now()
       RETURNING tools_enabled, writes_enabled, review_grants_enabled`,
      [workspaceId, val('toolsEnabled'), val('writesEnabled'), val('reviewGrantsEnabled'), userId],
    );
    const next = {
      toolsEnabled: rows[0]?.tools_enabled !== false,
      writesEnabled: rows[0]?.writes_enabled !== false,
      reviewGrantsEnabled: rows[0]?.review_grants_enabled === true,
    };
    // Turning grants off ends the active ones too, so turning them back on does not revive them.
    if (body.reviewGrantsEnabled === false) {
      await q(
        `UPDATE operator_mcp_review_grants SET status = 'revoked', decided_by = $2, decided_at = now()
          WHERE workspace_id = $1 AND status IN ('pending', 'approved')`,
        [workspaceId, userId],
      );
    }
    res.json(next);
  }));

  router.get('/reviews', wrap(async (req, res) => {
    const { workspaceId } = userOf(req);
    await q(
      `UPDATE operator_mcp_review_grants SET status = 'expired' WHERE workspace_id = $1 AND status = 'approved' AND expires_at <= now()`,
      [workspaceId],
    );
    const { rows } = await q(
      `SELECT g.id, g.mcp_client_name, g.categories, g.hours, g.status, g.requested_at, g.decided_at, g.expires_at,
              g.requested_by, coalesce(u.name, '') AS requested_by_name
         FROM operator_mcp_review_grants g LEFT JOIN users u ON u.id = g.requested_by
        WHERE g.workspace_id = $1 AND (g.status IN ('pending', 'approved') OR g.requested_at > now() - interval '7 days')
        ORDER BY g.requested_at DESC LIMIT 50`,
      [workspaceId],
    );
    res.json({
      reviews: rows.map((r: any) => ({
        id: r.id, clientName: r.mcp_client_name, categories: r.categories, hours: Number(r.hours), status: r.status,
        requestedAt: iso(r.requested_at), decidedAt: iso(r.decided_at), expiresAt: iso(r.expires_at),
        requestedBy: r.requested_by, requestedByName: r.requested_by_name,
      })),
    });
  }));

  async function decide(req: any, res: any, action: 'approve' | 'deny' | 'revoke') {
    const { workspaceId, userId } = userOf(req);
    const id = String(req.params.id || '');
    if (!UUID.test(id)) return res.status(400).json({ error: 'invalid_id' });
    const { rows } = await q(
      `SELECT requested_by, status, categories FROM operator_mcp_review_grants WHERE id = $1 AND workspace_id = $2`,
      [id, workspaceId],
    );
    if (!rows.length) return res.status(404).json({ error: 'not_found' });
    if (rows[0].requested_by !== userId && !(await isAdmin(workspaceId, userId))) return res.status(403).json({ error: 'requester_or_admin_only' });
    if (action === 'approve') {
      if (!(await getSettings(q, workspaceId)).reviewGrantsEnabled) return res.status(409).json({ error: 'review_grants_disabled' });
      // A message reaches a customer and can't be taken back: only an admin approves sending,
      // even their own session's request (an operator's own request needs an admin).
      const cats: string[] = Array.isArray(rows[0].categories) ? rows[0].categories : [];
      if (cats.includes(MESSAGES) && !(await isAdmin(workspaceId, userId))) return res.status(403).json({ error: 'admin_only_for_messages' });
      const r = await q(
        `UPDATE operator_mcp_review_grants SET status = 'approved', decided_by = $3, decided_at = now(), expires_at = now() + make_interval(hours => hours)
          WHERE id = $1 AND workspace_id = $2 AND status = 'pending' RETURNING expires_at`,
        [id, workspaceId, userId],
      );
      if (!r.rows.length) return res.status(409).json({ error: 'not_pending' });
      return res.json({ ok: true, status: 'approved', expiresAt: iso(r.rows[0].expires_at) });
    }
    const from = action === 'deny' ? ['pending'] : ['approved', 'pending'];
    const to = action === 'deny' ? 'denied' : 'revoked';
    const r = await q(
      `UPDATE operator_mcp_review_grants SET status = $4, decided_by = $3, decided_at = now()
        WHERE id = $1 AND workspace_id = $2 AND status = ANY($5) RETURNING id`,
      [id, workspaceId, userId, to, from],
    );
    if (!r.rows.length) return res.status(409).json({ error: 'not_' + from.join('_or_') });
    res.json({ ok: true, status: to });
  }
  router.post('/reviews/:id/approve', wrap((req, res) => decide(req, res, 'approve')));
  router.post('/reviews/:id/deny', wrap((req, res) => decide(req, res, 'deny')));
  router.post('/reviews/:id/revoke', wrap((req, res) => decide(req, res, 'revoke')));

  router.get('/activity', wrap(async (req, res) => {
    const { workspaceId } = userOf(req);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const { rows } = await q(
      `SELECT a.tool, a.outcome, a.target_id, a.duration_ms, a.created_at, a.user_id, coalesce(u.name, '') AS user_name
         FROM operator_mcp_audit a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.workspace_id = $1 ORDER BY a.created_at DESC LIMIT $2`,
      [workspaceId, limit],
    );
    res.json({
      activity: rows.map((r: any) => ({
        tool: r.tool, outcome: r.outcome, targetId: r.target_id, durationMs: Number(r.duration_ms),
        at: iso(r.created_at), userId: r.user_id, userName: r.user_name,
      })),
    });
  }));

  return router;
}
