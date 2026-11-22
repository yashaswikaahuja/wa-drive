import { Router, type Router as ExpressRouter } from 'express';
import { pool, authMiddleware } from '@cybercontrol/backend-core';
import { learnFromQr, rejectFact, verifyFact } from './learning.js';
import { ADDRESS_FIELDS, resolveAddress, type AddressInput } from './resolver.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_QR_CHARS = 12_000;
const MAX_FIELD_CHARS = 300;

function missingTables(e: any): boolean {
  return e?.code === '42P01' || e?.code === '42883';
}

function parseInput(raw: unknown): AddressInput | string {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'input must be an object';
  const input: AddressInput = {};
  for (const key of ADDRESS_FIELDS) {
    const v = (raw as Record<string, unknown>)[key];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' && typeof v !== 'number') return `${key} must be a string`;
    const s = String(v);
    if (s.length > MAX_FIELD_CHARS) return `${key} is too long`;
    input[key] = s;
  }
  return input;
}

const router: ExpressRouter = Router();

/**
 * POST /api/address/resolve
 * body: { qr?: string, input?: { village, post_office, ..., pincode }, profileId?: uuid }
 * The QR is tried first; the engine fills or checks everything else.
 * The raw QR and the input are never logged or stored.
 */
router.post('/resolve', authMiddleware, async (req: any, res) => {
  const { qr, profileId } = req.body || {};
  if (qr !== undefined && (typeof qr !== 'string' || qr.length > MAX_QR_CHARS)) {
    return res.status(400).json({ error: 'qr must be the scanned text, at most 12000 characters' });
  }
  if (profileId !== undefined && (typeof profileId !== 'string' || !UUID.test(profileId))) {
    return res.status(400).json({ error: 'profileId must be a uuid' });
  }
  const input = parseInput(req.body?.input);
  if (typeof input === 'string') return res.status(400).json({ error: input });
  if (!qr && !Object.keys(input).length) return res.status(400).json({ error: 'qr or input is required' });

  try {
    const result = await resolveAddress(pool, { qr, input });
    if (profileId) {
      const owned = await pool.query(
        'SELECT 1 FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
        [profileId, req.user.workspaceId],
      );
      if (owned.rows.length) {
        await learnFromQr(pool, result, req.user.workspaceId, profileId).catch((e: any) => {
          console.warn('[Address] QR evidence not recorded:', e?.code || e?.message);
        });
      }
    }
    res.json(result);
  } catch (e: any) {
    if (missingTables(e)) return res.status(503).json({ error: 'address_engine_not_installed' });
    console.error('[Address] resolve failed:', e?.code || e?.message);
    res.status(500).json({ error: 'address_resolve_failed' });
  }
});

export default router;

/**
 * Owner panel review queue, mounted under /owner/address behind the tailnet and owner key.
 *   GET  /facts?status=candidate&kind=police_station&limit=50
 *   POST /facts/:id/verify  { by }
 *   POST /facts/:id/reject  { by }
 */
export const ownerAddressRouter: ExpressRouter = Router();

const STATUSES = new Set(['candidate', 'trusted', 'verified', 'rejected']);
const KINDS = new Set(['police_station', 'post_office', 'block']);

ownerAddressRouter.get('/facts', async (req: any, res) => {
  const status = String(req.query.status || 'candidate');
  const kind = req.query.kind ? String(req.query.kind) : null;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  if (!STATUSES.has(status)) return res.status(400).json({ error: 'unknown status' });
  if (kind && !KINDS.has(kind)) return res.status(400).json({ error: 'unknown kind' });
  try {
    const { rows } = await req.pool.query(
      `SELECT f.id, f.fact_kind AS kind, f.scope_key AS "scopeKey", f.value, f.status,
              f.support_count AS support, f.workspace_count AS workspaces,
              f.correction_count AS corrections, f.verified_by AS "verifiedBy", f.updated_at AS "updatedAt",
              v.village_name AS village, v.subdistrict_name AS "subDistrict",
              v.district_name AS district, v.state_name AS state,
              (SELECT json_agg(json_build_object('id', r.id, 'value', r.value, 'status', r.status, 'support', r.support_count))
                 FROM address_facts r
                WHERE r.fact_kind = f.fact_kind AND r.scope_key = f.scope_key AND r.id <> f.id
                  AND r.status <> 'rejected') AS rivals
         FROM address_facts f
         LEFT JOIN geo_villages v
           ON f.scope_key LIKE 'v:%' AND v.village_code = substring(f.scope_key FROM 3)::int
        WHERE f.status = $1 AND ($2::text IS NULL OR f.fact_kind = $2)
        ORDER BY f.support_count DESC, f.updated_at DESC
        LIMIT $3`,
      [status, kind, limit],
    );
    res.json(rows);
  } catch (e: any) {
    if (missingTables(e)) return res.status(503).json({ error: 'address_engine_not_installed' });
    res.status(500).json({ error: 'address_facts_failed' });
  }
});

function reviewer(body: any): string {
  const by = typeof body?.by === 'string' ? body.by.trim().slice(0, 80) : '';
  return by || 'owner';
}

for (const [path, action] of [['verify', verifyFact], ['reject', rejectFact]] as const) {
  ownerAddressRouter.post(`/facts/:id/${path}`, async (req: any, res) => {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'id must be a uuid' });
    try {
      const ok = await action(req.pool, req.params.id, reviewer(req.body));
      if (!ok) return res.status(404).json({ error: 'fact not found' });
      res.json({ ok: true });
    } catch (e: any) {
      if (missingTables(e)) return res.status(503).json({ error: 'address_engine_not_installed' });
      res.status(500).json({ error: `address_fact_${path}_failed` });
    }
  });
}
