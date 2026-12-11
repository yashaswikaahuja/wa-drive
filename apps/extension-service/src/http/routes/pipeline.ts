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
  try {
    const out = await runFormPipeline(req.user.workspaceId, profileId, tabId);
    res.status(out.ok ? 200 : 409).json(out);
  } catch (e: any) {
    console.error('[pipeline] run failed:', e && e.message);
    res.status(500).json({ error: 'pipeline_failed' });
  }
});

export default router;
