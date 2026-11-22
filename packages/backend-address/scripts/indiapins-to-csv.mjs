#!/usr/bin/env node
// Convert the India Post directory bundled in a paramadeep/indiapins release
// (package/data/pincodes/*.json, rows [officename, pincode, officetype, <flag>, district, state])
// into the CSV layout import-pincodes.mjs reads.
//
//   gh release download --repo paramadeep/indiapins --pattern 'indiapins-*.tgz'
//   tar -xzf indiapins-*.tgz package/data
//   node scripts/indiapins-to-csv.mjs package/data/pincodes pincodes.csv
//
// The data is the All India Pincode Directory of the Department of Posts (data.gov.in, GODL-India).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error('usage: indiapins-to-csv.mjs <pincodes-json-dir> <out.csv>');
  process.exit(2);
}
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const lines = ['officename,pincode,officetype,district,statename'];
let n = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  for (const r of JSON.parse(readFileSync(join(dir, f), 'utf8'))) {
    if (!Array.isArray(r) || r.length < 6) continue;
    lines.push([r[0], r[1], r[2], r[4], r[5]].map(q).join(','));
    n++;
  }
}
if (!n) {
  console.error('no offices found');
  process.exit(1);
}
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`wrote ${n} offices to ${out}`);
