/**
 * POST /api/pipeline/run { profileId, tabId? } - run the form-filling pipeline on the
 * operator's open tab for one profile (docs/decisions/form-fill-pipeline.md).
 */
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { runFormPipeline } from '../../pipeline/service.js';

const router = Router();

router.post('/run', authMiddleware, async (req: any, res: any) => {
  const profileId = req.body && req.body.profileId ? String(req.body.profileId).slice(0, 80) : '';
  if (!profileId) return res.status(400).json({ error: 'profileId required' });
  const tabId = Number(req.body && req.body.tabId) || null;
  const started = Date.now();
  // One line per run, counts only (no values, no labels), so the diagnostics workflow can
  // tell whether popup Fill reached the pipeline and how it ended (#466 D5).
  const ws = String(req.user.workspaceId || '').slice(0, 8);
  console.log(`[pipeline] run start ws=${ws} tab=${tabId || '-'}`);
  try {
    const out: any = await runFormPipeline(req.user.workspaceId, profileId, tabId);
    let host = '-';
    try { host = out && out.url ? new URL(out.url).hostname : '-'; } catch { host = '-'; }
    const c = (out && out.context) || {};
    console.log(`[pipeline] run done ws=${ws} host=${host} ok=${!!(out && out.ok)} error=${(out && out.error) || '-'} boxes=${c.boxesOnPage ?? '-'} filled=${(out && out.filled) ?? '-'} failed=${(out && out.failed) ?? '-'} asked=${(out && out.asked) ?? '-'} retried=${c.retried ?? '-'} aiCalls=${c.aiCalls ?? '-'} ms=${Date.now() - started}`);
    res.status(out.ok ? 200 : 409).json(out);
  } catch (e: any) {
    console.error(`[pipeline] run failed ws=${ws} ms=${Date.now() - started}:`, e && e.message);
    res.status(500).json({ error: 'pipeline_failed' });
  }
});

export default router;
