/**
 * Derives a map point for every post office, village and district from the raw India Post
 * coordinates (geo_post_offices.latitude/longitude). Used to rank suggestions near the cafe.
 *
 * Raw India Post points are often missing, swapped or placed in the wrong district, so a point
 * is used only after it agrees with its neighbours:
 *   1. An office keeps its own point when it lies inside India and near the median point of
 *      its district (within 3x the district's median spread, at least 40 km).
 *   2. A village takes the point of the one checked office that has its name, in the same
 *      district, when that name is unique in the district. That point must then agree with the
 *      village's district and sub-district the same way, or it is dropped.
 *   3. Everything else falls back to the median point of its sub-district, then its district.
 *
 * The points are computed from raw data only, in temporary tables, so the result never depends
 * on an earlier run. Only rows whose point changed are then written: rewriting all ~680,000
 * villages bloats the table and its name index and slows village search until a vacuum (seen in
 * production after the first build). Run scripts/import-coordinates.mjs after each import; it
 * vacuums afterwards. About ten minutes for all of India.
 *
 * Needs one database connection for the whole call (pg.Client, a PoolClient, or a pool of one):
 * the temporary tables live in the session.
 */
import { INDIA_BOX, kmSql } from './geo.js';
import { placeKey } from './normalize.js';
import type { Db } from './resolver.js';

/** A point may lie this many times the median spread of its area from the area's centre. */
const SPREAD_FACTOR = 3;
const DISTRICT_MIN_RADIUS_KM = 40;
const SUBDISTRICT_MIN_RADIUS_KM = 15;
/** Fewer checked points than this and an area gets no centre (one wrong point would decide it). */
const MIN_DISTRICT_POINTS = 3;
const MIN_SUBDISTRICT_POINTS = 2;

export interface CoordinateStats {
  offices: Record<string, number>;
  villages: Record<string, number>;
  districts: { total: number; withPoint: number; pairedWithIndiaPost: number };
  /** Rows written by this run (point added, moved or removed). 0 on a rerun with the same data. */
  changed: { offices: number; villages: number; districts: number };
}

const median = (col: string) => `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${col})`;
const inBox = (lat: string, lng: string) =>
  `${lat} BETWEEN ${INDIA_BOX.minLat} AND ${INDIA_BOX.maxLat} AND ${lng} BETWEEN ${INDIA_BOX.minLng} AND ${INDIA_BOX.maxLng}`;
/** LGD sub-district; test and partial imports may only have its name. */
const SUBDISTRICT = `coalesce(v.subdistrict_code::text, v.district_code || '|' || coalesce(v.subdistrict_name, ''))`;

/** LGD and India Post name directions differently (Pashchim Champaran / West Champaran). */
const DIRECTIONS: Record<string, string> = {
  pashchim: 'west', paschim: 'west', pachim: 'west', pashchimi: 'west', western: 'west',
  purbi: 'east', purba: 'east', purva: 'east', purvi: 'east', poorvi: 'east', eastern: 'east',
  uttar: 'north', uttari: 'north', northern: 'north',
  dakshin: 'south', dakshini: 'south', dakshina: 'south', southern: 'south',
};
export function districtBridgeKey(name: string): string {
  const words = name.toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(Boolean);
  return placeKey(words.map((w) => DIRECTIONS[w] ?? w).join(' '));
}

/**
 * Pairs each LGD district (geo_districts) with the India Post district that names it, in the
 * same state: the same name once directions are spelled alike, else the closest name
 * (pg_trgm similarity at least 0.5). Districts with no pair get no India Post points.
 */
async function districtBridge(db: Db): Promise<{ codes: number[]; keys: string[] }> {
  const { rows: lgd } = await db.query('SELECT district_code, district_name, state_key FROM geo_districts');
  const { rows: post } = await db.query('SELECT DISTINCT district_name, district_key, state_key FROM geo_post_offices');
  const byName = new Map<string, string>();
  for (const p of post) byName.set(`${p.state_key}|${districtBridgeKey(p.district_name)}`, p.district_key);
  const { rows: similar } = await db.query(`
    WITH post AS (SELECT DISTINCT district_key, state_key FROM geo_post_offices)
    SELECT d.district_code, b.district_key
      FROM geo_districts d
      CROSS JOIN LATERAL (
        SELECT p.district_key FROM post p
         WHERE p.state_key = d.state_key AND similarity(p.district_key, d.district_key) >= 0.5
         ORDER BY similarity(p.district_key, d.district_key) DESC, p.district_key LIMIT 1) b`);
  const bySimilarity = new Map<number, string>(similar.map((r: any) => [Number(r.district_code), r.district_key]));
  const codes: number[] = [];
  const keys: string[] = [];
  for (const d of lgd) {
    const code = Number(d.district_code);
    const key = byName.get(`${d.state_key}|${districtBridgeKey(d.district_name)}`) ?? bySimilarity.get(code);
    if (key) { codes.push(code); keys.push(key); }
  }
  return { codes, keys };
}

/**
 * Deletes the 'office' points of temp table `table` (alias t) that lie far from the centre of
 * their group. `group` is an SQL expression over t. A group with too few points has no centre:
 * its points are deleted when `dropUnchecked`, otherwise kept.
 */
function checkSpread(table: string, key: string, group: string, minPoints: number, minRadius: number, dropUnchecked: boolean): string {
  return `
    WITH pts AS (
      SELECT t.${key} AS id, ${group} AS g, t.lat, t.lng FROM ${table} t WHERE t.coord = 'office'),
    c AS (
      SELECT g, ${median('lat')} AS clat, ${median('lng')} AS clng
        FROM pts GROUP BY g HAVING count(*) >= ${minPoints}),
    d AS (
      SELECT pts.id, pts.g, ${kmSql('pts.lat', 'pts.lng', 'c.clat', 'c.clng')} AS km
        FROM pts JOIN c USING (g)),
    r AS (SELECT g, ${median('km')} AS r50 FROM d GROUP BY g),
    keep AS (
      SELECT d.id FROM d JOIN r USING (g)
       WHERE d.km <= greatest(${minRadius}, ${SPREAD_FACTOR} * r.r50))
    DELETE FROM ${table} t
     WHERE t.coord = 'office'
       AND NOT EXISTS (SELECT 1 FROM keep WHERE keep.id = t.${key})
       ${dropUnchecked ? '' : `AND EXISTS (SELECT 1 FROM d WHERE d.id = t.${key})`}`;
}

/** Writes temp-table points back to `table`, touching only rows whose point differs. */
async function writeBack(db: Db, table: string, key: string, temp: string, withCoord: boolean): Promise<number> {
  const coordSet = withCoord ? ', place_coord = p.coord' : '';
  const coordDiff = withCoord ? ' OR g.place_coord IS DISTINCT FROM p.coord' : '';
  const coordNull = withCoord ? ', place_coord = NULL' : '';
  const set = await db.query(`
    UPDATE ${table} g SET place_lat = p.lat, place_lng = p.lng${coordSet}
      FROM ${temp} p
     WHERE g.${key} = p.id
       AND (g.place_lat IS DISTINCT FROM p.lat OR g.place_lng IS DISTINCT FROM p.lng${coordDiff})`) as any;
  const cleared = await db.query(`
    UPDATE ${table} g SET place_lat = NULL, place_lng = NULL${coordNull}
     WHERE (g.place_lat IS NOT NULL${withCoord ? ' OR g.place_coord IS NOT NULL' : ''})
       AND NOT EXISTS (SELECT 1 FROM ${temp} p WHERE p.id = g.${key})`) as any;
  return (set.rowCount ?? 0) + (cleared.rowCount ?? 0);
}

async function build(db: Db): Promise<CoordinateStats> {
  await db.query(`CREATE TEMP TABLE cc_office_pt (
    id bigint PRIMARY KEY, state_key text, district_key text, lat float8, lng float8, coord text) ON COMMIT DROP`);
  await db.query(`CREATE TEMP TABLE cc_village_pt (
    id integer PRIMARY KEY, district_code integer, sub text, lat float8, lng float8, coord text) ON COMMIT DROP`);
  await db.query(`CREATE TEMP TABLE cc_district_pt (id integer PRIMARY KEY, lat float8, lng float8) ON COMMIT DROP`);

  // 1. Offices: raw points inside India, checked against their (India Post) district.
  await db.query(`
    INSERT INTO cc_office_pt
    SELECT id, state_key, district_key, latitude, longitude, 'office'
      FROM geo_post_offices WHERE ${inBox('latitude', 'longitude')}`);
  await db.query(checkSpread('cc_office_pt', 'id', `t.state_key || '|' || t.district_key`, MIN_DISTRICT_POINTS, DISTRICT_MIN_RADIUS_KM, true));

  // 2. Villages named like exactly one checked office in their district (and alone with that
  //    name in the district): many branch offices are named after the village they sit in.
  const bridge = await districtBridge(db);
  await db.query(`
    WITH b AS (SELECT * FROM unnest($1::int[], $2::text[]) AS b(district_code, post_district_key)),
    m AS (
      SELECT v.village_code, min(p.lat) AS lat, min(p.lng) AS lng, count(*) AS n
        FROM geo_villages v
        JOIN b ON b.district_code = v.district_code
        JOIN geo_post_offices o
          ON o.office_key = v.village_key AND o.state_key = v.state_key AND o.district_key = b.post_district_key
        JOIN cc_office_pt p ON p.id = o.id
       GROUP BY v.village_code),
    single AS (
      SELECT district_code, village_key FROM geo_villages GROUP BY district_code, village_key HAVING count(*) = 1)
    INSERT INTO cc_village_pt
    SELECT v.village_code, v.district_code, ${SUBDISTRICT}, m.lat, m.lng, 'office'
      FROM geo_villages v
      JOIN m ON m.village_code = v.village_code AND m.n = 1
      JOIN single ON single.district_code = v.district_code AND single.village_key = v.village_key`, [bridge.codes, bridge.keys]);
  // District check first (a point needs agreeing neighbours), then the finer sub-district check,
  // which leaves a sub-district's only point alone.
  await db.query(checkSpread('cc_village_pt', 'id', 't.district_code::text', MIN_DISTRICT_POINTS, DISTRICT_MIN_RADIUS_KM, true));
  await db.query(checkSpread('cc_village_pt', 'id', 't.sub', MIN_SUBDISTRICT_POINTS, SUBDISTRICT_MIN_RADIUS_KM, false));

  // 3a. LGD district centres: the checked village points, else the centre of the paired India
  //     Post district.
  await db.query(`
    INSERT INTO cc_district_pt
    SELECT district_code, ${median('lat')}, ${median('lng')}
      FROM cc_village_pt WHERE coord = 'office'
     GROUP BY district_code HAVING count(*) >= ${MIN_DISTRICT_POINTS}`);
  await db.query(`
    WITH b AS (SELECT * FROM unnest($1::int[], $2::text[]) AS b(district_code, post_district_key)),
    c AS (
      SELECT state_key, district_key, ${median('lat')} AS lat, ${median('lng')} AS lng
        FROM cc_office_pt WHERE coord = 'office'
       GROUP BY state_key, district_key HAVING count(*) >= ${MIN_DISTRICT_POINTS})
    INSERT INTO cc_district_pt
    SELECT d.district_code, c.lat, c.lng
      FROM geo_districts d
      JOIN b ON b.district_code = d.district_code
      JOIN c ON c.state_key = d.state_key AND c.district_key = b.post_district_key
     WHERE NOT EXISTS (SELECT 1 FROM cc_district_pt x WHERE x.id = d.district_code)`, [bridge.codes, bridge.keys]);

  // 3b. Offices without a checked point: their India Post district's centre.
  await db.query(`
    WITH c AS (
      SELECT state_key, district_key, ${median('lat')} AS lat, ${median('lng')} AS lng
        FROM cc_office_pt WHERE coord = 'office'
       GROUP BY state_key, district_key HAVING count(*) >= ${MIN_DISTRICT_POINTS})
    INSERT INTO cc_office_pt
    SELECT o.id, o.state_key, o.district_key, c.lat, c.lng, 'district'
      FROM geo_post_offices o
      JOIN c ON c.state_key = o.state_key AND c.district_key = o.district_key
     WHERE NOT EXISTS (SELECT 1 FROM cc_office_pt p WHERE p.id = o.id)`);

  // 3c. Villages without a point: their sub-district's centre, then their district's.
  await db.query(`
    WITH c AS (
      SELECT sub, ${median('lat')} AS lat, ${median('lng')} AS lng
        FROM cc_village_pt WHERE coord = 'office'
       GROUP BY sub HAVING count(*) >= ${MIN_SUBDISTRICT_POINTS})
    INSERT INTO cc_village_pt
    SELECT v.village_code, v.district_code, c.sub, c.lat, c.lng, 'subdistrict'
      FROM geo_villages v
      JOIN c ON c.sub = ${SUBDISTRICT}
     WHERE NOT EXISTS (SELECT 1 FROM cc_village_pt p WHERE p.id = v.village_code)`);
  await db.query(`
    INSERT INTO cc_village_pt
    SELECT v.village_code, v.district_code, ${SUBDISTRICT}, d.lat, d.lng, 'district'
      FROM geo_villages v
      JOIN cc_district_pt d ON d.id = v.district_code
     WHERE NOT EXISTS (SELECT 1 FROM cc_village_pt p WHERE p.id = v.village_code)`);

  // 4. Write back only what changed.
  const changed = {
    offices: await writeBack(db, 'geo_post_offices', 'id', 'cc_office_pt', true),
    villages: await writeBack(db, 'geo_villages', 'village_code', 'cc_village_pt', true),
    districts: await writeBack(db, 'geo_districts', 'district_code', 'cc_district_pt', false),
  };

  const count = async (table: string, temp: string) => {
    const { rows } = await db.query(`SELECT coord AS k, count(*)::int AS n FROM ${temp} GROUP BY 1`);
    const { rows: [t] } = await db.query(`SELECT count(*)::int AS n FROM ${table}`);
    const out: Record<string, number> = Object.fromEntries(rows.map((r: any) => [r.k, Number(r.n)]));
    const none = Number(t.n) - Object.values(out).reduce((a, b) => a + b, 0);
    if (none) out.none = none;
    return out;
  };
  const { rows: [d] } = await db.query('SELECT (SELECT count(*)::int FROM geo_districts) AS total, (SELECT count(*)::int FROM cc_district_pt) AS with_point');
  return {
    offices: await count('geo_post_offices', 'cc_office_pt'),
    villages: await count('geo_villages', 'cc_village_pt'),
    districts: { total: Number(d.total), withPoint: Number(d.with_point), pairedWithIndiaPost: bridge.codes.length },
    changed,
  };
}

/** One transaction: search never sees a half-written set of points. */
export async function buildCoordinates(db: Db): Promise<CoordinateStats> {
  await db.query('BEGIN');
  try {
    const stats = await build(db);
    await db.query('COMMIT');
    return stats;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

/** Reclaims space left by changed rows and refreshes planner statistics. Outside a transaction. */
export async function vacuumGeoTables(db: Db): Promise<void> {
  await db.query('VACUUM (ANALYZE) geo_post_offices, geo_villages, geo_districts');
}
