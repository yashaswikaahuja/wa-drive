/**
 * The cafe's location for ranking suggestions: workspaces.lat/lng (migration 010), written by
 * PATCH /api/auth/workspace. location_source 'gps' (browser) or 'manual' (typed address) is
 * precise; 'ip' (guessed at login) is only good enough to tell the state.
 *
 * Read on every village search keystroke, so it is cached per workspace for a few minutes.
 * A cafe that moves or upgrades IP to GPS is picked up after the cache expires.
 */
import { inIndia } from './geo.js';
import type { Db } from './resolver.js';
import type { CafeLocation } from './village-search.js';

const TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 5000;
const PRECISE = new Set(['gps', 'manual']);

const cache = new Map<string, { at: number; value: CafeLocation | null }>();

export async function cafeLocation(db: Db, workspaceId: string | undefined | null): Promise<CafeLocation | null> {
  if (!workspaceId) return null;
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: CafeLocation | null = null;
  try {
    const { rows } = await db.query('SELECT lat, lng, location_source FROM workspaces WHERE id = $1', [workspaceId]);
    const r = rows[0];
    const p = r ? { lat: Number(r.lat), lng: Number(r.lng) } : null;
    if (r && r.lat != null && r.lng != null && inIndia(p)) value = { ...p, precise: PRECISE.has(r.location_source) };
  } catch (e: any) {
    // Search still works without a location; it just is not ranked by distance.
    console.warn('[Address] cafe location unavailable:', e?.code || e?.message);
    return null;
  }
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(workspaceId, { at: Date.now(), value });
  return value;
}

/** Tests only. */
export function clearCafeLocationCache(): void {
  cache.clear();
}
