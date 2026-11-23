/**
 * Village suggestions while the operator types (profile village field).
 *
 * Searches LGD villages and their hamlets (geo_village_aliases) by sound-alike key: prefix
 * matches first ("bika" finds Bikaipur), then pg_trgm similarity. The profile's district or
 * state, when known, narrows the search. Picking a suggestion lets the caller run
 * resolveAddress on it to fill sub-district, block, district, state and learned facts.
 */
import { placeKey } from './normalize.js';
import { aliasRows, matchDistricts, mergeVillageRows, type Db, type VillageRow } from './resolver.js';

export interface VillageSuggestion {
  code: number;
  /** Name to put in the village field: the hamlet when a hamlet matched. */
  name: string;
  /** LGD village the hamlet belongs to; null when the match is the LGD village itself. */
  lgdVillage: string | null;
  subDistrict: string | null;
  block: string | null;
  district: string;
  state: string;
}

export interface VillageSearchOptions {
  district?: string;
  state?: string;
  limit?: number;
}

const toSuggestion = (r: VillageRow): VillageSuggestion => ({
  code: r.village_code,
  name: r.alias_name || r.village_name,
  lgdVillage: r.alias_name ? r.village_name : null,
  subDistrict: r.subdistrict_name ?? null,
  block: r.block_name ?? null,
  district: r.district_name,
  state: r.state_name,
});

export async function searchVillages(db: Db, q: string, opts: VillageSearchOptions = {}): Promise<VillageSuggestion[]> {
  // placeKey output is lower-case letters, digits and spaces; strip anything else so the key
  // is safe inside a LIKE pattern.
  const key = placeKey(q).replace(/[^a-z0-9 ]/g, '');
  if (key.length < 2) return [];
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const stateKey = opts.state ? placeKey(opts.state) || null : null;
  let districtCodes: number[] | null = null;
  if (opts.district && placeKey(opts.district)) {
    const matches = await matchDistricts(db, placeKey(opts.district), stateKey);
    if (matches.length) districtCodes = matches.filter((m) => m.sim >= matches[0].sim - 0.05).map((m) => m.district_code);
  }
  // A known district already pins the state; a state filter on top would only hide spellings.
  const state = districtCodes ? null : stateKey;

  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE (village_key LIKE $1 || '%' OR village_key % $1)
        AND ($2::int[] IS NULL OR district_code = ANY($2::int[]))
        AND ($3::text IS NULL OR state_key = $3)
      ORDER BY (village_key LIKE $1 || '%') DESC, sim DESC, village_name
      LIMIT $4`,
    [key, districtCodes, state, limit * 2],
  );
  const hamlets = await aliasRows(
    db, key,
    'AND ($2::int[] IS NULL OR v.district_code = ANY($2::int[])) AND ($3::text IS NULL OR v.state_key = $3)',
    [districtCodes, state], limit,
  );
  // Prefix matches rank above fuzzy ones: the operator is still typing the name.
  const scored = [...rows.map((r: any) => ({ ...r, sim: Number(r.sim) })), ...hamlets].map((r: VillageRow) => ({
    ...r,
    sim: r.sim + (placeKey(r.alias_name || r.village_name).startsWith(key) ? 1 : 0),
  }));
  return mergeVillageRows(scored, limit).map(toSuggestion);
}
