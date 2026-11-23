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
 * Every run clears the derived columns and rebuilds them from raw data only, so the result
 * depends on the imported data and this code, never on an earlier run. Run it after each
 * import (scripts/build-coordinates.mjs). Takes a few minutes for all of India.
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
 * Clears the points of `table` rows (alias t, flagged place_coord = 'office') that lie far from
 * the centre of their group. `group` is an SQL expression over t. A group with too few points
 * has no centre: its points are cleared when `dropUnchecked`, otherwise left as they are.
 */
function checkSpread(table: string, key: string, group: string, minPoints: number, minRadius: number, dropUnchecked: boolean): string {
  return `
    WITH pts AS (
      SELECT t.${key} AS id, ${group} AS g, t.place_lat AS lat, t.place_lng AS lng
        FROM ${table} t WHERE t.place_coord = 'office'),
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
    UPDATE ${table} t SET place_lat = NULL, place_lng = NULL, place_coord = NULL
     WHERE t.place_coord = 'office'
       AND NOT EXISTS (SELECT 1 FROM keep WHERE keep.id = t.${key})
       ${dropUnchecked ? '' : `AND EXISTS (SELECT 1 FROM d WHERE d.id = t.${key})`}`;
}

export async function buildCoordinates(db: Db): Promise<CoordinateStats> {
  // Start from nothing: derived columns never feed the next run.
  await db.query('UPDATE geo_post_offices SET place_lat = NULL, place_lng = NULL, place_coord = NULL WHERE place_coord IS NOT NULL OR place_lat IS NOT NULL');
  await db.query('UPDATE geo_villages SET place_lat = NULL, place_lng = NULL, place_coord = NULL WHERE place_coord IS NOT NULL OR place_lat IS NOT NULL');
  await db.query('UPDATE geo_districts SET place_lat = NULL, place_lng = NULL WHERE place_lat IS NOT NULL');

  // 1. Offices: raw points inside India, checked against their (India Post) district.
  await db.query(`
    UPDATE geo_post_offices SET place_lat = latitude, place_lng = longitude, place_coord = 'office'
     WHERE ${inBox('latitude', 'longitude')}`);
  await db.query(checkSpread('geo_post_offices', 'id', `t.state_key || '|' || t.district_key`, MIN_DISTRICT_POINTS, DISTRICT_MIN_RADIUS_KM, true));

  // 2. Villages named like exactly one checked office in their district (and alone with that
  //    name in the district): many branch offices are named after the village they sit in.
  const bridge = await districtBridge(db);
  await db.query(`
    WITH b AS (SELECT * FROM unnest($1::int[], $2::text[]) AS b(district_code, post_district_key)),
    m AS (
      SELECT v.village_code, min(o.place_lat) AS lat, min(o.place_lng) AS lng, count(*) AS n
        FROM geo_villages v
        JOIN b ON b.district_code = v.district_code
        JOIN geo_post_offices o
          ON o.office_key = v.village_key AND o.state_key = v.state_key AND o.district_key = b.post_district_key
       WHERE o.place_coord = 'office'
       GROUP BY v.village_code),
    single AS (
      SELECT district_code, village_key FROM geo_villages GROUP BY district_code, village_key HAVING count(*) = 1)
    UPDATE geo_villages v SET place_lat = m.lat, place_lng = m.lng, place_coord = 'office'
      FROM m, single
     WHERE m.n = 1 AND v.village_code = m.village_code
       AND single.district_code = v.district_code AND single.village_key = v.village_key`, [bridge.codes, bridge.keys]);
  // District check first (a point needs agreeing neighbours), then the finer sub-district check,
  // which leaves a sub-district's only point alone.
  await db.query(checkSpread('geo_villages', 'village_code', 't.district_code::text', MIN_DISTRICT_POINTS, DISTRICT_MIN_RADIUS_KM, true));
  await db.query(checkSpread('geo_villages', 'village_code', SUBDISTRICT.replace(/\bv\./g, 't.'), MIN_SUBDISTRICT_POINTS, SUBDISTRICT_MIN_RADIUS_KM, false));

  // 3a. LGD district centres: the checked village points, else the centre of the paired India
  //     Post district.
  await db.query(`
    WITH c AS (
      SELECT district_code, ${median('place_lat')} AS lat, ${median('place_lng')} AS lng
        FROM geo_villages WHERE place_coord = 'office'
       GROUP BY district_code HAVING count(*) >= ${MIN_DISTRICT_POINTS})
    UPDATE geo_districts d SET place_lat = c.lat, place_lng = c.lng FROM c WHERE d.district_code = c.district_code`);
  await db.query(`
    WITH b AS (SELECT * FROM unnest($1::int[], $2::text[]) AS b(district_code, post_district_key)),
    c AS (
      SELECT state_key, district_key, ${median('place_lat')} AS lat, ${median('place_lng')} AS lng
        FROM geo_post_offices WHERE place_coord = 'office'
       GROUP BY state_key, district_key HAVING count(*) >= ${MIN_DISTRICT_POINTS})
    UPDATE geo_districts d SET place_lat = c.lat, place_lng = c.lng
      FROM b, c
     WHERE d.place_lat IS NULL AND b.district_code = d.district_code
       AND c.state_key = d.state_key AND c.district_key = b.post_district_key`, [bridge.codes, bridge.keys]);

  // 3b. Offices without a checked point: their India Post district's centre.
  await db.query(`
    WITH c AS (
      SELECT state_key, district_key, ${median('place_lat')} AS lat, ${median('place_lng')} AS lng
        FROM geo_post_offices WHERE place_coord = 'office'
       GROUP BY state_key, district_key HAVING count(*) >= ${MIN_DISTRICT_POINTS})
    UPDATE geo_post_offices o SET place_lat = c.lat, place_lng = c.lng, place_coord = 'district'
      FROM c WHERE o.place_coord IS NULL AND o.state_key = c.state_key AND o.district_key = c.district_key`);

  // 3c. Villages without a point: their sub-district's centre, then their district's.
  await db.query(`
    WITH c AS (
      SELECT ${SUBDISTRICT} AS g, ${median('v.place_lat')} AS lat, ${median('v.place_lng')} AS lng
        FROM geo_villages v WHERE v.place_coord = 'office'
       GROUP BY 1 HAVING count(*) >= ${MIN_SUBDISTRICT_POINTS})
    UPDATE geo_villages v SET place_lat = c.lat, place_lng = c.lng, place_coord = 'subdistrict'
      FROM c WHERE v.place_coord IS NULL AND ${SUBDISTRICT} = c.g`);
  await db.query(`
    UPDATE geo_villages v SET place_lat = d.place_lat, place_lng = d.place_lng, place_coord = 'district'
      FROM geo_districts d
     WHERE v.place_coord IS NULL AND d.district_code = v.district_code AND d.place_lat IS NOT NULL`);

  const count = async (table: string) => {
    const { rows } = await db.query(`SELECT coalesce(place_coord, 'none') AS k, count(*)::int AS n FROM ${table} GROUP BY 1`);
    return Object.fromEntries(rows.map((r: any) => [r.k, Number(r.n)]));
  };
  const { rows: [d] } = await db.query('SELECT count(*)::int AS total, count(place_lat)::int AS with_point FROM geo_districts');
  return {
    offices: await count('geo_post_offices'),
    villages: await count('geo_villages'),
    districts: { total: Number(d.total), withPoint: Number(d.with_point), pairedWithIndiaPost: bridge.codes.length },
  };
}
