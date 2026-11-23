/**
 * Village and town suggestions while the operator types (profile village field).
 *
 * Sources: LGD villages, their hamlets (geo_village_aliases), and towns, which are India Post
 * head and sub post offices (LGD's village list has no urban places such as Gaya or Patna).
 *
 * Ranking: the profile's district first, then its state, then the rest of India; a full
 * name match anywhere still beats a weak sound-alike next door. Outside the profile's state
 * only names that start with what was typed, or sound very close, are shown.
 */
import { placeKey, postOfficeDisplay } from './normalize.js';
import { aliasRows, matchDistricts, type Db, type VillageRow } from './resolver.js';

export interface VillageSuggestion {
  /** village: LGD village. hamlet: linked to an LGD village. town: India Post head or sub office. */
  kind: 'village' | 'hamlet' | 'town';
  /** LGD village code; null for towns. */
  code: number | null;
  /** Name to put in the village field. */
  name: string;
  /** LGD village a hamlet belongs to; null otherwise. */
  lgdVillage: string | null;
  subDistrict: string | null;
  block: string | null;
  district: string;
  state: string;
  /** Towns only: the office's PIN code and name. */
  pincode?: string;
  postOffice?: string;
}

export interface VillageSearchOptions {
  district?: string;
  state?: string;
  limit?: number;
}

const DISTRICT_BONUS = 0.6;
const STATE_BONUS = 0.3;
/** Outside the profile's state, a sound-alike must be at least this close to be shown. */
const FAR_MIN_SIMILARITY = 0.6;

interface Scored { s: VillageSuggestion; score: number }

async function villageRows(db: Db, key: string, where: string, params: unknown[], limit: number): Promise<VillageRow[]> {
  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE (village_key LIKE $1 || '%' OR village_key % $1) ${where}
      ORDER BY (village_key LIKE $1 || '%') DESC, sim DESC, village_name
      LIMIT ${limit}`,
    [key, ...params],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

async function townRows(db: Db, key: string, where: string, params: unknown[], limit: number) {
  const { rows } = await db.query(
    `SELECT office_name, pincode, district_name, state_name, similarity(office_key, $1) AS sim
       FROM geo_post_offices
      WHERE (office_key LIKE $1 || '%' OR office_key % $1)
        AND (upper(coalesce(office_type, '')) IN ('HO', 'SO') OR office_name ~* '\\s(h|s)\\.?\\s*o\\.?$')
        ${where}
      ORDER BY (office_key LIKE $1 || '%') DESC, sim DESC, office_name
      LIMIT ${limit}`,
    [key, ...params],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

export async function searchVillages(db: Db, q: string, opts: VillageSearchOptions = {}): Promise<VillageSuggestion[]> {
  // placeKey output is lower-case letters, digits and spaces; strip anything else so the key
  // is safe inside a LIKE pattern.
  const key = placeKey(q).replace(/[^a-z0-9 ]/g, '');
  if (key.length < 2) return [];
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const stateKey = opts.state ? placeKey(opts.state) || null : null;
  const districtKey = opts.district ? placeKey(opts.district) || null : null;
  let districtCodes: number[] = [];
  let districtNames = new Set<string>();
  if (districtKey) {
    const matches = await matchDistricts(db, districtKey, stateKey);
    const close = matches.filter((m) => m.sim >= matches[0].sim - 0.05);
    districtCodes = close.map((m) => m.district_code);
    districtNames = new Set(close.map((m) => m.district_key));
  }
  // The profile's state, or the state of its district when the state is not filled in.
  const stateKeys = new Set<string>(stateKey ? [stateKey] : []);
  if (!stateKeys.size && districtCodes.length) {
    const { rows } = await db.query('SELECT DISTINCT state_key FROM geo_districts WHERE district_code = ANY($1::int[])', [districtCodes]);
    for (const r of rows) stateKeys.add(r.state_key);
  }
  const states = [...stateKeys];

  // Each scope gets its own query so a weak match next door is not crowded out by India.
  // All of India only from 3 letters: two letters match too much to rank usefully.
  const india = key.replace(/ /g, '').length >= 3;
  const villageQueries: Promise<VillageRow[]>[] = india ? [villageRows(db, key, '', [], limit * 2)] : [];
  if (states.length) villageQueries.push(villageRows(db, key, 'AND state_key = ANY($2::text[])', [states], limit * 2));
  if (districtCodes.length) villageQueries.push(villageRows(db, key, 'AND district_code = ANY($2::int[])', [districtCodes], limit));
  const townQueries = india ? [townRows(db, key, '', [], limit)] : [];
  if (states.length) townQueries.push(townRows(db, key, 'AND state_key = ANY($2::text[])', [states], limit));
  const [villageSets, hamlets, townSets] = await Promise.all([
    Promise.all(villageQueries),
    india || states.length ? aliasRows(db, key, '', [], limit) : Promise.resolve([] as VillageRow[]),
    Promise.all(townQueries),
  ]);

  const nearness = (district: string, state: string) => {
    const d = placeKey(district);
    const inDistrict = [...districtNames].some((n) => n === d);
    const inState = stateKeys.has(placeKey(state));
    return { bonus: inDistrict ? DISTRICT_BONUS : inState ? STATE_BONUS : 0, near: inDistrict || inState };
  };
  const scored = new Map<string, Scored>();
  const add = (s: VillageSuggestion, name: string, sim: number) => {
    const prefix = placeKey(name).startsWith(key);
    const { bonus, near } = nearness(s.district, s.state);
    if (!near && !prefix && sim < FAR_MIN_SIMILARITY) return;
    const score = sim + (prefix ? 1 : 0) + bonus;
    const id = `${s.kind}:${s.code ?? `${s.name}|${s.district}|${s.pincode}`}`;
    const seen = scored.get(id);
    if (!seen || score > seen.score) scored.set(id, { s, score });
  };

  for (const r of villageSets.flat()) {
    add({ kind: 'village', code: r.village_code, name: r.village_name, lgdVillage: null, subDistrict: r.subdistrict_name ?? null, block: r.block_name ?? null, district: r.district_name, state: r.state_name }, r.village_name, r.sim);
  }
  for (const r of hamlets) {
    add({ kind: 'hamlet', code: r.village_code, name: r.alias_name!, lgdVillage: r.village_name, subDistrict: r.subdistrict_name ?? null, block: r.block_name ?? null, district: r.district_name, state: r.state_name }, r.alias_name!, r.sim);
  }
  for (const r of townSets.flat()) {
    const name = postOfficeDisplay(r.office_name);
    add({ kind: 'town', code: null, name, lgdVillage: null, subDistrict: null, block: null, district: r.district_name, state: r.state_name, pincode: r.pincode, postOffice: name }, name, r.sim);
  }
  return [...scored.values()]
    .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
    .slice(0, limit)
    .map((x) => x.s);
}
