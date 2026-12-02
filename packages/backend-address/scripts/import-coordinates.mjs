#!/usr/bin/env node
// Load India Post office coordinates into geo_post_offices.latitude/longitude, then rebuild the
// derived map points of offices, villages and districts (src/coordinates.ts).
//
//   pnpm --filter @cybercontrol/backend-address build
//   DATABASE_URL=postgres://... node scripts/import-coordinates.mjs <file.csv> [--state Bihar] [--dry-run]
//   DATABASE_URL=postgres://... node scripts/import-coordinates.mjs            # rebuild only
//
// Run after import-pincodes.mjs and import-lgd-villages.mjs (offices must exist to get a point).
// The CSV needs OfficeName, Pincode, Latitude, Longitude columns, as in the All India Pincode
// Directory of the Department of Posts (data.gov.in, GODL-India). The workflow uses a pinned
// copy of that directory: https://github.com/harshvardhaniimi/IndiaPIN (data-raw/pincode.csv).
// Offices are matched on (pincode, office name key); unmatched rows are counted and skipped.
import pg from 'pg';
import { buildCoordinates, vacuumGeoTables } from '../dist/coordinates.js';
import { placeKey, postOfficeKey } from '../dist/normalize.js';
import { parseArgs, pick, readCsv } from './csv.mjs';

const BATCH = 2000;
const args = parseArgs(process.argv.slice(2));
if (!args.dryRun && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required');
  process.exit(2);
}
const stateFilter = args.state ? placeKey(args.state) : null;
const client = args.dryRun ? null : new pg.Client({ connectionString: process.env.DATABASE_URL });
await client?.connect();

// Only offices whose raw point differs are written (a full rewrite bloats the table).
const UPDATE = `
UPDATE geo_post_offices o SET latitude = u.lat, longitude = u.lng
  FROM unnest($1::text[], $2::text[], $3::float8[], $4::float8[]) AS u(pincode, office_key, lat, lng)
 WHERE o.pincode = u.pincode AND o.office_key = u.office_key
   AND (o.latitude IS DISTINCT FROM u.lat OR o.longitude IS DISTINCT FROM u.lng)`;

function coord(v) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

let batch = [];
let read = 0;
let updated = 0;
let noPoint = 0;

async function flush() {
  if (!batch.length) return;
  if (client) {
    const cols = Array.from({ length: 4 }, (_, i) => batch.map((r) => r[i]));
    const res = await client.query(UPDATE, cols);
    updated += res.rowCount ?? 0;
  }
  batch = [];
}

if (args.file) {
  const seen = new Set();
  for await (const row of readCsv(args.file)) {
    const pincode = pick(row, ['pincode', 'pin']).replace(/\D/g, '');
    const office = pick(row, ['officename', 'office']);
    if (!/^[1-9]\d{5}$/.test(pincode) || !office) continue;
    if (stateFilter && placeKey(pick(row, ['statename', 'state'])) !== stateFilter) continue;
    const lat = coord(pick(row, ['latitude']));
    const lng = coord(pick(row, ['longitude']));
    if (lat === null || lng === null) { noPoint++; continue; }
    const key = postOfficeKey(office);
    // One UPDATE ... FROM must not see the same office twice.
    if (seen.has(`${pincode}|${key}`)) continue;
    seen.add(`${pincode}|${key}`);
    read++;
    batch.push([pincode, key, lat, lng]);
    if (batch.length >= BATCH) await flush();
  }
  await flush();
  console.log(`[coordinates] ${read} offices with a point in the file (${noPoint} without), ${client ? `${updated} imported offices got a new or changed point` : 'dry run'}`);
}

if (client) {
  try {
    const stats = await buildCoordinates(client);
    console.log('[coordinates] offices  ', JSON.stringify(stats.offices));
    console.log('[coordinates] villages ', JSON.stringify(stats.villages));
    console.log('[coordinates] districts', JSON.stringify(stats.districts));
    console.log('[coordinates] changed  ', JSON.stringify(stats.changed));
    // Changed rows leave dead row versions behind; clean them now so village search stays fast.
    await vacuumGeoTables(client);
    console.log('[coordinates] vacuumed geo tables');
  } finally {
    await client.end();
  }
}
