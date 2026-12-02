/**
 * Village and town suggestions while the operator types (profile village field).
 *
 * Sources: LGD villages, their hamlets (geo_village_aliases), and towns, which are India Post
 * head and sub post offices (LGD's village list has no urban places such as Gaya or Patna).
 *
 * Ranking, strongest first:
 *   - how well the name matches (names that start with what was typed first);
 *   - the profile's district, then its state (the customer's own address, when known);
 *   - distance from the cafe (workspaces.lat/lng), using the map points built by
 *     src/coordinates.ts. With a profile district the distance only orders places inside it;
 *     without one it decides which district comes first.
 * Inside the profile's district and the cafe's district sound-alikes count (spelling variants);
 * elsewhere only names that start with what was typed are searched, which keeps each keystroke
 * fast.
 */
import { distanceKm, inIndia, kmSql, type Point } from './geo.js';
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
  /** Sub-division (anumandal) of the block, from geo_block_subdivisions (Bihar). Null when unknown. */
  subDivision: string | null;
  district: string;
  state: string;
  /** Towns only: the office's PIN code and name. */
  pincode?: string;
  postOffice?: string;
  /**
   * Approximate road-independent distance from the cafe in km. Only when the cafe's location is
   * precise (GPS or typed) and the place's point is its own or its sub-district's.
   */
  distanceKm?: number;
}

/** Where the cafe is (workspaces.lat/lng). precise: GPS or typed; false: guessed from the IP. */
export interface CafeLocation extends Point { precise: boolean }

export interface VillageSearchOptions {
  district?: string;
  state?: string;
  limit?: number;
  near?: CafeLocation | null;
}

const DISTRICT_BONUS = 1.2;
const STATE_BONUS = 0.3;
/** Outside the profile's state, a sound-alike must be at least this close to be shown. */
const FAR_MIN_SIMILARITY = 0.6;
/** A town and a village with the same name: the town is more likely what was meant. */
const TOWN_BONUS = 0.1;
/**
 * Distance bonus: weight * e^(-km / NEAR_SCALE_KM), so 0 km gets the full weight, 50 km about a
 * third, 150 km a twentieth. Without a profile district the weight is above DISTRICT_BONUS: a
 * name that starts with what was typed nearby beats a sound-alike that matches fully far away
 * (seen on Bihar data: "bika" near Muhra listed Bhikha, Araria, 287 km, before Bikaipur, 27 km).
 * With a profile district it is a tie-breaker.
 */
const NEAR_WEIGHT = 1.5;
const NEAR_WEIGHT_WITH_PROFILE = 0.4;
const NEAR_SCALE_KM = 50;
/** A place without a point, in one of the cafe's districts, counts as this far away. */
const HOME_DISTRICT_KM = 25;
/** Places this close to the cafe count as near for the sound-alike filter. */
const NEAR_KM = 100;
/** The cafe's districts: the nearest, plus any whose centre is this close. */
const HOME_RADIUS_KM = 50;
const MAX_HOME_DISTRICTS = 4;
/** Points that are a district centre are too rough to show as a distance. */
const SHOWN_COORDS = new Set(['office', 'subdistrict']);

interface Scored { s: VillageSuggestion; score: number }
interface Pt { lat: number | null; lng: number | null; coord: string | null }

const point = (r: any): Pt => ({
  lat: r.place_lat == null ? null : Number(r.place_lat),
  lng: r.place_lng == null ? null : Number(r.place_lng),
  coord: r.place_coord ?? null,
});

/**
 * Villages in a district (sound-alikes too, pg_trgm %). Only used inside districts: over a whole
 * state or India the trigram index cannot narrow a short key well and takes about a second;
 * those scopes match on the name start (prefixVillageRows).
 */
async function villageRows(db: Db, key: string, where: string, params: unknown[], limit: number): Promise<VillageRow[]> {
  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            place_lat, place_lng, place_coord, similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE (village_key LIKE $1 || '%' OR village_key % $1) ${where}
      ORDER BY (village_key LIKE $1 || '%') DESC, sim DESC, village_name
      LIMIT ${limit}`,
    [key, ...params],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

/** Smallest string above every string that starts with `key` (keys are [a-z0-9 ]). */
const prefixEnd = (key: string) => key.slice(0, -1) + String.fromCharCode(key.charCodeAt(key.length - 1) + 1);

/**
 * Villages whose name starts with `key`, in all of India or in `states`. Ranked inside
 * idx_geo_villages_key_prefix (migration 024) without reading the table, then only the top rows
 * are fetched: a 3-letter key matches thousands of villages, and reading them all from a cold
 * disk took 1 to 2 seconds. The range comparison (~>=~, ~<~) uses that index whatever plan
 * Postgres picks for the parameters.
 */
async function prefixVillageRows(db: Db, key: string, states: string[] | null, limit: number): Promise<VillageRow[]> {
  const { rows } = await db.query(
    `SELECT v.village_code, v.village_name, v.subdistrict_name, v.block_name, v.district_name, v.state_name,
            v.place_lat, v.place_lng, v.place_coord, k.sim
       FROM (SELECT village_code, similarity(village_key, $1) AS sim
               FROM geo_villages
              WHERE village_key ~>=~ $1 AND village_key ~<~ $2
                AND ($3::text[] IS NULL OR state_key = ANY($3::text[]))
              ORDER BY sim DESC, village_key, village_code
              LIMIT ${limit}) k
       JOIN geo_villages v ON v.village_code = k.village_code
      ORDER BY k.sim DESC, v.village_name`,
    [key, prefixEnd(key), states],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

async function townRows(db: Db, key: string, where: string, params: unknown[], limit: number, fuzzy: boolean) {
  const { rows } = await db.query(
    `SELECT office_name, pincode, district_name, state_name, place_lat, place_lng, place_coord,
            similarity(office_key, $1) AS sim
       FROM geo_post_offices
      WHERE (office_key LIKE $1 || '%' ${fuzzy ? 'OR office_key % $1' : ''})
        AND (upper(coalesce(office_type, '')) IN ('HO', 'SO') OR office_name ~* '\\s(h|s)\\.?\\s*o\\.?$')
        ${where}
      ORDER BY (office_key LIKE $1 || '%') DESC, sim DESC, office_name
      LIMIT ${limit}`,
    [key, ...params],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

interface District { district_code: number; district_key: string; state_key: string; km: number }

/**
 * The villages nearest the cafe whose name starts with what was typed. Ranking by score alone
 * would only see the best-named rows of each scope (LIMIT), and a short query has hundreds of
 * prefix matches in a district; this scope makes sure the nearest of them are candidates.
 */
async function nearestVillageRows(db: Db, key: string, codes: number[], near: Point, limit: number): Promise<VillageRow[]> {
  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            place_lat, place_lng, place_coord, similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE village_key LIKE $1 || '%' AND district_code = ANY($2::int[]) AND place_lat IS NOT NULL
      ORDER BY ${kmSql('$3', '$4', 'place_lat', 'place_lng')}, village_name
      LIMIT ${limit}`,
    [key, codes, near.lat, near.lng],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
}

/** The LGD districts around the cafe, nearest first (geo_districts has about 800 rows). */
async function homeDistricts(db: Db, near: Point): Promise<District[]> {
  const { rows } = await db.query(
    `SELECT district_code, district_key, state_key, ${kmSql('$1', '$2', 'place_lat', 'place_lng')} AS km
       FROM geo_districts WHERE place_lat IS NOT NULL
      ORDER BY km LIMIT ${MAX_HOME_DISTRICTS}`,
    [near.lat, near.lng],
  );
  const all = rows.map((r: any) => ({ ...r, km: Number(r.km) }));
  return all.filter((d: District, i: number) => i === 0 || d.km <= HOME_RADIUS_KM);
}

export async function searchVillages(db: Db, q: string, opts: VillageSearchOptions = {}): Promise<VillageSuggestion[]> {
  // placeKey output is lower-case letters, digits and spaces; strip anything else so the key
  // is safe inside a LIKE pattern.
  const key = placeKey(q).replace(/[^a-z0-9 ]/g, '');
  if (key.length < 2) return [];
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const stateKey = opts.state ? placeKey(opts.state) || null : null;
  const districtKey = opts.district ? placeKey(opts.district) || null : null;
  const near = inIndia(opts.near) ? opts.near! : null;

  // The profile's district (bonus) and the cafe's districts (distance) are both searched for
  // sound-alikes.
  let profileCodes: number[] = [];
  let profileDistricts = new Set<string>();
  if (districtKey) {
    const matches = await matchDistricts(db, districtKey, stateKey);
    const close = matches.filter((m) => m.sim >= matches[0].sim - 0.05);
    profileCodes = close.map((m) => m.district_code);
    profileDistricts = new Set(close.map((m) => m.district_key));
  }
  const home = near ? await homeDistricts(db, near) : [];
  // An IP location is only good enough to tell the state.
  const homeUsed = near?.precise ? home : home.slice(0, 1);
  const homeKeys = new Set(near?.precise ? homeUsed.map((d) => d.district_key) : []);

  // The profile's state, or the state of its district when the state is not filled in, or else
  // the cafe's state.
  const stateKeys = new Set<string>(stateKey ? [stateKey] : []);
  if (!stateKeys.size && profileCodes.length) {
    const { rows } = await db.query('SELECT DISTINCT state_key FROM geo_districts WHERE district_code = ANY($1::int[])', [profileCodes]);
    for (const r of rows) stateKeys.add(r.state_key);
  }
  if (!stateKeys.size && homeUsed.length) stateKeys.add(homeUsed[0].state_key);
  const states = [...stateKeys];
  const fuzzyCodes = [...new Set([...profileCodes, ...(near?.precise ? homeUsed.map((d) => d.district_code) : [])])];
  const fuzzyNames = [...new Set([...profileDistricts, ...homeKeys])];

  // Each scope gets its own query so a weak match next door is not crowded out by India.
  // All of India only from 3 letters: two letters match too much to rank usefully.
  const india = key.replace(/ /g, '').length >= 3;
  const villageQueries: Promise<VillageRow[]>[] = india ? [prefixVillageRows(db, key, null, limit * 2)] : [];
  if (states.length) villageQueries.push(prefixVillageRows(db, key, states, limit * 2));
  if (fuzzyCodes.length) villageQueries.push(villageRows(db, key, 'AND district_code = ANY($2::int[])', [fuzzyCodes], limit * 2));
  if (fuzzyCodes.length && near?.precise) villageQueries.push(nearestVillageRows(db, key, fuzzyCodes, near, limit));
  const townQueries = india ? [townRows(db, key, '', [], limit, false)] : [];
  if (states.length) townQueries.push(townRows(db, key, 'AND state_key = ANY($2::text[])', [states], limit, false));
  if (fuzzyNames.length) townQueries.push(townRows(db, key, 'AND district_key = ANY($2::text[])', [fuzzyNames], limit, true));
  const [villageSets, hamlets, townSets] = await Promise.all([
    Promise.all(villageQueries),
    india || states.length ? aliasRows(db, key, '', [], limit) : Promise.resolve([] as VillageRow[]),
    Promise.all(townQueries),
  ]);

  const nearWeight = profileDistricts.size ? NEAR_WEIGHT_WITH_PROFILE : NEAR_WEIGHT;
  const scored = new Map<string, Scored>();
  const add = (s: VillageSuggestion, name: string, sim: number, p: Pt) => {
    const prefix = placeKey(name).startsWith(key);
    const d = placeKey(s.district);
    const inDistrict = [...profileDistricts].some((n) => n === d);
    const inState = stateKeys.has(placeKey(s.state));
    let km: number | null = null;
    let nearBonus = 0;
    if (near?.precise) {
      if (p.lat != null && p.lng != null) km = distanceKm(near, { lat: p.lat, lng: p.lng });
      else if (homeKeys.has(d)) km = HOME_DISTRICT_KM;
      if (km != null) nearBonus = nearWeight * Math.exp(-km / NEAR_SCALE_KM);
    }
    const isNear = inDistrict || inState || (km != null && km <= NEAR_KM);
    if (!isNear && !prefix && sim < FAR_MIN_SIMILARITY) return;
    const score = sim + (prefix ? 1 : 0) + (inDistrict ? DISTRICT_BONUS : inState ? STATE_BONUS : 0)
      + nearBonus + (s.kind === 'town' ? TOWN_BONUS : 0);
    if (near?.precise && p.lat != null && p.coord && SHOWN_COORDS.has(p.coord) && km != null) s.distanceKm = Math.round(km);
    const id = `${s.kind}:${s.code ?? `${s.name}|${s.district}|${s.pincode}`}`;
    const seen = scored.get(id);
    if (!seen || score > seen.score) scored.set(id, { s, score });
  };

  for (const r of villageSets.flat()) {
    add({ kind: 'village', code: r.village_code, name: r.village_name, lgdVillage: null, subDistrict: r.subdistrict_name ?? null, block: r.block_name ?? null, subDivision: null, district: r.district_name, state: r.state_name }, r.village_name, r.sim, point(r));
  }
  for (const r of hamlets) {
    add({ kind: 'hamlet', code: r.village_code, name: r.alias_name!, lgdVillage: r.village_name, subDistrict: r.subdistrict_name ?? null, block: r.block_name ?? null, subDivision: null, district: r.district_name, state: r.state_name }, r.alias_name!, r.sim, point(r));
  }
  for (const r of townSets.flat()) {
    const name = postOfficeDisplay(r.office_name);
    add({ kind: 'town', code: null, name, lgdVillage: null, subDistrict: null, block: null, subDivision: null, district: r.district_name, state: r.state_name, pincode: r.pincode, postOffice: name }, name, r.sim, point(r));
  }
  const top = [...scored.values()]
    .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
    .slice(0, limit)
    .map((x) => x.s);
  await addSubDivisions(db, top);
  return top;
}

/**
 * Sets subDivision on the villages and hamlets in the result: one query on the few rows shown.
 * The block decides. Many LGD villages have a sub-district but no block; those take the
 * sub-division their sub-district's other villages have, only when all of them agree. Without
 * the table (migration 025 not applied) the field stays null.
 */
async function addSubDivisions(db: Db, items: VillageSuggestion[]): Promise<void> {
  const codes = [...new Set(items.filter((s) => s.code != null).map((s) => s.code as number))];
  if (!codes.length) return;
  try {
    const { rows } = await db.query(
      `SELECT v.village_code, COALESCE(own.subdivision_name, via_sub.subdivision_name) AS subdivision_name
         FROM geo_villages v
         LEFT JOIN geo_block_subdivisions own ON own.block_code = v.block_code
         LEFT JOIN LATERAL (
           SELECT min(b.subdivision_name) AS subdivision_name
             FROM geo_villages w JOIN geo_block_subdivisions b ON b.block_code = w.block_code
            WHERE v.block_code IS NULL AND w.district_code = v.district_code
              AND w.subdistrict_code = v.subdistrict_code
           HAVING count(DISTINCT b.subdivision_name) = 1
         ) via_sub ON true
        WHERE v.village_code = ANY($1::int[])`,
      [codes],
    );
    const byVillage = new Map<number, string>(rows.filter((r: any) => r.subdivision_name).map((r: any) => [Number(r.village_code), r.subdivision_name]));
    for (const s of items) if (s.code != null) s.subDivision = byVillage.get(s.code) ?? null;
  } catch (e: any) {
    if (e?.code !== '42P01') throw e;
  }
}
