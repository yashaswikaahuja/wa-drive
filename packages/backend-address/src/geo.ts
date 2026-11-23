/**
 * Distances between points on the map, for ranking place suggestions near the cafe.
 * The JS and SQL forms compute the same great-circle (haversine) distance in kilometres.
 */
export interface Point { lat: number; lng: number }

const EARTH_DIAMETER_KM = 12742;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return EARTH_DIAMETER_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** SQL expression for distanceKm. Arguments are SQL expressions (columns or $n parameters). */
export function kmSql(lat1: string, lng1: string, lat2: string, lng2: string): string {
  return `(${EARTH_DIAMETER_KM} * asin(least(1, sqrt(`
    + `power(sin(radians((${lat2}) - (${lat1})) / 2), 2)`
    + ` + cos(radians(${lat1})) * cos(radians(${lat2})) * power(sin(radians((${lng2}) - (${lng1})) / 2), 2)))))`;
}

/** A box around India. India Post rows outside it have swapped, zero or garbage coordinates. */
export const INDIA_BOX = { minLat: 6, maxLat: 37.5, minLng: 68, maxLng: 97.5 } as const;

export function inIndia(p: Partial<Point> | null | undefined): p is Point {
  return !!p && typeof p.lat === 'number' && typeof p.lng === 'number'
    && Number.isFinite(p.lat) && Number.isFinite(p.lng)
    && p.lat >= INDIA_BOX.minLat && p.lat <= INDIA_BOX.maxLat
    && p.lng >= INDIA_BOX.minLng && p.lng <= INDIA_BOX.maxLng;
}
