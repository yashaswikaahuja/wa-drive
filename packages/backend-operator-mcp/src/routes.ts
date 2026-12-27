/**
 * /api/operator-mcp: Hub tools for the cyb-ext MCP server (ADR-0015, contract
 * docs/contracts/operator-mcp.md). extension-service lists GET /tools and forwards
 * POST /call; nothing else calls this.
 */
import express, { Router } from 'express';
import { JWT_SECRET } from '@cybercontrol/backend-core';
import { loadOperator, verifyCaller, type Operator, type Query } from './auth.js';
import { createLimits } from './limits.js';
import { getSettings, writeAudit } from './store.js';
import { sessionGrant } from './grants.js';
import { findTool, targetOf, toolDefinitions, ToolError, type ToolContext, type ToolResult } from './tools.js';

export interface OperatorMcpDeps {
  q: Query;
  driveStatus: ToolContext['driveStatus'];
  conflicts: ToolContext['conflicts'];
  viewFile: ToolContext['viewFile'];
  /** Write tools' work (backend-customers), injected by the app; without them the tools answer not_available. */
  moveFiles?: ToolContext['moveFiles'];
  deletePerson?: ToolContext['deletePerson'];
  /** The other write tools' work (document type, tag, re-read), injected the same way (services.ts). */
  services?: ToolContext['services'];
  /** Read on every request so a rotated secret applies without a restart. */
  secret?: () => string;
  jwtSecret?: string;
  now?: () => number;
}

const toolError = (code: string, extra?: Record<string, string>): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error: code, ...extra }) }],
  isError: true,
});

export function createOperatorMcpRouter(deps: OperatorMcpDeps): Router {
  const router = Router();
  const secret = deps.secret ?? (() => process.env.OPERATOR_MCP_SECRET || '');
  const jwtSecret = deps.jwtSecret ?? JWT_SECRET;
  const limits = createLimits(deps.now);

  router.use(express.json({ limit: '64kb' }));

  router.use(async (req: any, res, next) => {
    const v = verifyCaller(req.headers, secret(), jwtSecret);
    if (!v.ok) return res.status(401).json({ error: 'unauthorized' });
    try {
      const op = await loadOperator(deps.q, v.caller);
      if (!op) return res.status(401).json({ error: 'unauthorized' });
      const settings = await getSettings(deps.q, op.workspaceId);
      if (!settings.toolsEnabled) return res.status(403).json({ error: 'tools_disabled' });
      req.operator = op;
      req.operatorSettings = settings;
      next();
    } catch (e: any) {
      console.warn('[OperatorMcp] auth check failed:', e?.code || e?.message);
      res.status(503).json({ error: 'hub_error' });
    }
  });

  router.get('/tools', (_req, res) => {
    res.json({ tools: toolDefinitions() });
  });

  router.post('/call', async (req: any, res) => {
    const op: Operator = req.operator;
    const name = req.body?.name;
    const args = req.body?.arguments ?? {};
    const tool = findTool(name);
    const started = Date.now();
    // Ids and counts a tool adds for its audit row (the write tools: which files, from whom).
    const auditDetails: Record<string, unknown> = {};
    const audit = (outcome: string) => writeAudit(deps.q, {
      workspaceId: op.workspaceId, userId: op.userId, mcpClientId: op.mcpClientId, mcpSessionId: op.mcpSessionId,
      tool: tool ? tool.name : 'unknown', targetId: targetOf(args), outcome, durationMs: Date.now() - started,
      details: Object.keys(auditDetails).length ? auditDetails : null,
    });
    if (!tool) { await audit('unknown_tool'); return res.json(toolError('unknown_tool')); }
    if (typeof args !== 'object' || Array.isArray(args)) { await audit('invalid_arguments'); return res.json(toolError('invalid_arguments')); }
    const lim = limits.take(op.workspaceId, op.mcpSessionId, tool.name);
    if (!lim.ok) {
      await audit('rate_limited');
      return res.status(429).json({ error: 'rate_limited', retryAfterSec: lim.retryAfterSec });
    }
    const settings = req.operatorSettings;
    let reveal = new Set<any>();
    let changesApproved = false;
    let messagesApproved = false;
    try {
      // Grants count only while the workspace allows them (owner switch, checked on every call).
      // The changes approval (file_changes) also needs the writes switch.
      if (settings.reviewGrantsEnabled) {
        const g = await sessionGrant(deps.q, op);
        reveal = g.reveal;
        changesApproved = g.changes && settings.writesEnabled;
        messagesApproved = g.messages && settings.writesEnabled;
      }
    } catch (e: any) {
      console.warn('[OperatorMcp] grant check failed:', e?.code || e?.message);
      await audit('hub_error');
      return res.json(toolError('hub_error'));
    }
    const ctx: ToolContext = {
      q: deps.q, op, driveStatus: deps.driveStatus, conflicts: deps.conflicts, viewFile: deps.viewFile,
      moveFiles: deps.moveFiles, deletePerson: deps.deletePerson, services: deps.services, reveal, settings, changesApproved, messagesApproved, auditDetails,
    };
    try {
      const result = await tool.run(ctx, args);
      await audit('ok');
      res.json(result);
    } catch (e: any) {
      if (e instanceof ToolError) { await audit(e.code); return res.json(toolError(e.code, e.extra)); }
      console.warn(`[OperatorMcp] ${tool.name} failed:`, e?.code || e?.message);
      await audit('hub_error');
      res.json(toolError('hub_error'));
    }
  });

  return router;
}
