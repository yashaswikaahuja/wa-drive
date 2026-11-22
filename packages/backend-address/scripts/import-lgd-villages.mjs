#!/usr/bin/env node
// Import a Local Government Directory village CSV into geo_villages, then rebuild geo_districts.
//
//   pnpm --filter @cybercontrol/backend-address build
//   DATABASE_URL=postgres://... node scripts/import-lgd-villages.mjs <file.csv> [--state Bihar] [--dry-run]
//
// Accepts the "All Villages" report, or the "Subdistrict, Village, Block and GPS mapping" report
// to add block names. Run the villages file first; a block file only fills block columns on
// villages that already exist, so the order of later runs does not matter.
// Source: https://lgdirectory.gov.in (mirror: https://ramseraph.github.io/opendata/lgd/)
// Licence: Government Open Data License - India (attribution required).
import pg from 'pg';
import { placeKey } from '../dist/normalize.js';
import { parseArgs, pick, readCsv } from './csv.mjs';

const BATCH = 1000;
const args = parseArgs(process.argv.slice(2));
if (!args.file) {
  console.error('usage: import-lgd-villages.mjs <file.csv> [--state <name>] [--dry-run]');
  process.exit(2);
}
if (!args.dryRun && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required');
  process.exit(2);
}

const stateFilter = args.state ? placeKey(args.state) : null;
const pool = args.dryRun ? null : new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

const COL = {
  stateCode: ['statecode', 'statelgdcode'],
  stateName: ['statenameinenglish', 'statename'],
  districtCode: ['districtcode', 'districtlgdcode'],
  districtName: ['districtnameinenglish', 'districtname'],
  subCode: ['subdistrictcode', 'subdistrictlgdcode'],
  subName: ['subdistrictnameinenglish', 'subdistrictname'],
  villageCode: ['villagecode', 'villagelgdcode'],
  villageName: ['villagenameinenglish', 'villagename'],
  villageLocal: ['villagenameinlocallanguage', 'villagenamelocal'],
  blockCode: ['blockcode', 'blocklgdcode'],
  blockName: ['blocknameinenglish', 'blockname'],
  census2011: ['census2011code', 'census2011villagecode'],
};

const UPSERT = `
INSERT INTO geo_villages (village_code, village_name, village_name_local, village_key, subdistrict_code,
  subdistrict_name, block_code, block_name, district_code, district_name, district_key, state_code,
  state_name, state_key, census2011_code)
SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::int[],
  $8::text[], $9::int[], $10::text[], $11::text[], $12::int[], $13::text[], $14::text[], $15::text[])
ON CONFLICT (village_code) DO UPDATE SET
  village_name = EXCLUDED.village_name,
  village_name_local = COALESCE(EXCLUDED.village_name_local, geo_villages.village_name_local),
  village_key = EXCLUDED.village_key,
  subdistrict_code = COALESCE(EXCLUDED.subdistrict_code, geo_villages.subdistrict_code),
  subdistrict_name = COALESCE(EXCLUDED.subdistrict_name, geo_villages.subdistrict_name),
  block_code = COALESCE(EXCLUDED.block_code, geo_villages.block_code),
  block_name = COALESCE(EXCLUDED.block_name, geo_villages.block_name),
  district_code = EXCLUDED.district_code, district_name = EXCLUDED.district_name,
  district_key = EXCLUDED.district_key, state_code = EXCLUDED.state_code,
  state_name = EXCLUDED.state_name, state_key = EXCLUDED.state_key,
  census2011_code = COALESCE(EXCLUDED.census2011_code, geo_villages.census2011_code),
  imported_at = now()`;

const REBUILD_DISTRICTS = `
INSERT INTO geo_districts (district_code, district_name, district_key, state_code, state_name, state_key)
SELECT DISTINCT ON (district_code) district_code, district_name, district_key, state_code, state_name, state_key
  FROM geo_villages ORDER BY district_code
ON CONFLICT (district_code) DO UPDATE SET
  district_name = EXCLUDED.district_name, district_key = EXCLUDED.district_key,
  state_code = EXCLUDED.state_code, state_name = EXCLUDED.state_name, state_key = EXCLUDED.state_key`;

const int = (v) => (/^\d+$/.test(v) ? Number(v) : null);

let batch = [];
let seen = new Set();
let imported = 0;
let skipped = 0;

async function flush() {
  if (!batch.length) return;
  if (pool) {
    const cols = Array.from({ length: 15 }, (_, i) => batch.map((r) => r[i]));
    await pool.query(UPSERT, cols);
  }
  imported += batch.length;
  batch = [];
  seen = new Set();
}

for await (const row of readCsv(args.file)) {
  const villageCode = int(pick(row, COL.villageCode));
  const villageName = pick(row, COL.villageName);
  const districtCode = int(pick(row, COL.districtCode));
  const districtName = pick(row, COL.districtName);
  const stateCode = int(pick(row, COL.stateCode));
  const stateName = pick(row, COL.stateName);
  if (!villageCode || !villageName || !districtCode || !districtName || !stateCode || !stateName) { skipped++; continue; }
  const stateKey = placeKey(stateName);
  if (stateFilter && stateKey !== stateFilter) continue;
  if (seen.has(villageCode)) continue;
  seen.add(villageCode);
  batch.push([
    villageCode, villageName, pick(row, COL.villageLocal) || null, placeKey(villageName),
    int(pick(row, COL.subCode)), pick(row, COL.subName) || null,
    int(pick(row, COL.blockCode)), pick(row, COL.blockName) || null,
    districtCode, districtName, placeKey(districtName), stateCode, stateName, stateKey,
    pick(row, COL.census2011) || null,
  ]);
  if (batch.length >= BATCH) await flush();
}
await flush();
if (pool) {
  await pool.query(REBUILD_DISTRICTS);
  await pool.end();
}
console.log(`[villages] ${args.dryRun ? 'parsed' : 'upserted'} ${imported} villages, skipped ${skipped} incomplete rows`);
