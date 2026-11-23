#!/usr/bin/env node
// Import the India Post "All India Pincode Directory" CSV into geo_post_offices.
//
//   pnpm --filter @cybercontrol/backend-address build
//   DATABASE_URL=postgres://... node scripts/import-pincodes.mjs <file.csv> [--state Bihar] [--dry-run]
//
// Source: https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month
// Licence: Government Open Data License - India (attribution required).
// Re-running is safe: rows are upserted on (pincode, office name key).
import pg from 'pg';
import { placeKey, postOfficeKey } from '../dist/normalize.js';
import { parseArgs, pick, readCsv } from './csv.mjs';

const BATCH = 1000;
const args = parseArgs(process.argv.slice(2));
if (!args.file) {
  console.error('usage: import-pincodes.mjs <file.csv> [--state <name>] [--dry-run]');
  process.exit(2);
}
if (!args.dryRun && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required');
  process.exit(2);
}

const stateFilter = args.state ? placeKey(args.state) : null;
const pool = args.dryRun ? null : new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

const UPSERT = `
INSERT INTO geo_post_offices (office_name, office_key, office_type, delivery, pincode, division_name,
  region_name, circle_name, district_name, district_key, state_name, state_key, latitude, longitude)
SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
  $8::text[], $9::text[], $10::text[], $11::text[], $12::text[], $13::float8[], $14::float8[])
ON CONFLICT (pincode, office_key) DO UPDATE SET
  office_name = EXCLUDED.office_name, office_type = EXCLUDED.office_type, delivery = EXCLUDED.delivery,
  division_name = EXCLUDED.division_name, region_name = EXCLUDED.region_name, circle_name = EXCLUDED.circle_name,
  district_name = EXCLUDED.district_name, district_key = EXCLUDED.district_key,
  state_name = EXCLUDED.state_name, state_key = EXCLUDED.state_key,
  -- The monthly directory has no coordinates; keep the ones import-coordinates.mjs loaded.
  latitude = COALESCE(EXCLUDED.latitude, geo_post_offices.latitude),
  longitude = COALESCE(EXCLUDED.longitude, geo_post_offices.longitude), imported_at = now()`;

function coord(v) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

let batch = [];
let seen = new Set();
let imported = 0;
let skipped = 0;

async function flush() {
  if (!batch.length) return;
  if (pool) {
    const cols = Array.from({ length: 14 }, (_, i) => batch.map((r) => r[i]));
    await pool.query(UPSERT, cols);
  }
  imported += batch.length;
  batch = [];
  seen = new Set();
}

for await (const row of readCsv(args.file)) {
  const pincode = pick(row, ['pincode', 'pin']).replace(/\D/g, '');
  const office = pick(row, ['officename', 'office']);
  const district = pick(row, ['district', 'districtname']);
  const state = pick(row, ['statename', 'state']);
  if (!/^[1-9]\d{5}$/.test(pincode) || !office || !district || !state) { skipped++; continue; }
  const stateKey = placeKey(state);
  if (stateFilter && stateKey !== stateFilter) continue;
  const officeKey = postOfficeKey(office);
  // One INSERT ... ON CONFLICT cannot touch the same key twice.
  const dedupe = `${pincode}|${officeKey}`;
  if (seen.has(dedupe)) continue;
  seen.add(dedupe);
  batch.push([
    office, officeKey, pick(row, ['officetype']) || null, pick(row, ['delivery', 'deliverystatus']) || null,
    pincode, pick(row, ['divisionname']) || null, pick(row, ['regionname']) || null, pick(row, ['circlename']) || null,
    district, placeKey(district), state, stateKey,
    coord(pick(row, ['latitude'])), coord(pick(row, ['longitude'])),
  ]);
  if (batch.length >= BATCH) await flush();
}
await flush();
await pool?.end();
console.log(`[pincodes] ${args.dryRun ? 'parsed' : 'upserted'} ${imported} offices, skipped ${skipped} incomplete rows`);
