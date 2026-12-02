// Address suggestion regression check against a real database.
//
// Runs fixed searches (Rajgir, Gaya, Patna, Charwara, Bikaipur, ...) from fixed cafe locations
// and fails when a known answer drops out or the near-cafe order flips. It calls searchVillages
// directly, so it needs no login and no cafe account.
//
// Production (after a backend deploy or an address data run), inside the backend container, so
// the deployed code and the live data are what is checked:
//   docker compose exec -T backend node --input-type=module - < scripts/live-check.mjs
// Locally, after `pnpm build`, from packages/backend-address:
//   ADDRESS_LIB=dist DATABASE_URL=... node scripts/live-check.mjs
//
// Env: DATABASE_URL (required), ADDRESS_LIB (folder with village-search.js; default: the
// package installed under ./node_modules), CHECK_MAX_MS (fail when a search is slower; default:
// report only). Prints place names and timings only. Exit 1 on any failed case.
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Cafe locations, as the cafe's GPS would give them. */
const CAFES = {
  rajgir: { lat: 25.0275, lng: 85.421, precise: true },
  gaya: { lat: 24.7955, lng: 85.0002, precise: true },
  patna: { lat: 25.5941, lng: 85.1376, precise: true },
  rajgirIp: { lat: 25.0275, lng: 85.421, precise: false },
};

/**
 * expect.has: a suggestion matching every given field must be in the first `within` results.
 * expect.first: the first result must match these fields.
 * expect.firstMaxKm: the first result must carry distanceKm and be at most this far.
 * expect.noDistance: no result may carry distanceKm (the cafe's location is only a guess).
 * expect.maxKm: the matched suggestion's distanceKm must be at most this.
 * pending: a known gap; reported, never fails (turn it into a normal case once fixed).
 */
const CASES = [
  { name: 'town near the cafe', q: 'rajgir', near: 'rajgir', expect: { has: { name: 'Rajgir', district: 'Nalanda' }, within: 1, maxKm: 5 } },
  { name: 'district town by name', q: 'gaya', near: 'rajgir', expect: { has: { name: 'Gaya', district: 'Gaya' }, within: 3 } },
  { name: 'state capital by name', q: 'patna', near: 'rajgir', expect: { has: { name: 'Patna', district: 'Patna' }, within: 3 } },
  { name: 'hamlet by prefix, linked to its LGD village', q: 'charw', near: 'rajgir', expect: { has: { name: 'Charwara', kind: 'hamlet', lgdVillage: 'Bikaipur', district: 'Gaya' }, within: 3 } },
  { name: 'village in the profile district', q: 'bikaipur', near: 'rajgir', district: 'Gaya', state: 'Bihar', expect: { has: { name: 'Bikaipur', kind: 'village', district: 'Gaya' }, within: 3 } },
  { name: 'common name, nearest first (Gaya cafe)', q: 'rampur', near: 'gaya', expect: { firstMaxKm: 30 } },
  { name: 'common name, nearest first (Patna cafe)', q: 'rampur', near: 'patna', expect: { firstMaxKm: 30 } },
  { name: 'profile district wins over cafe distance', q: 'rampur', near: 'patna', district: 'Gaya', state: 'Bihar', expect: { first: { district: 'Gaya' } } },
  { name: 'no distance from an IP-only location', q: 'rajgir', near: 'rajgirIp', expect: { noDistance: true, has: { name: 'Rajgir' }, within: 3 } },
  { name: 'urban locality', q: 'kankarbagh', near: 'patna', pending: 'no open source lists urban localities yet (learned localities PR)', expect: { has: { name: 'Kankarbagh', district: 'Patna' }, within: 3 } },
];

function libDir() {
  if (process.env.ADDRESS_LIB) return path.resolve(process.env.ADDRESS_LIB);
  return path.resolve('node_modules/@cybercontrol/backend-address/dist');
}

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const matches = (s, want) => Object.entries(want).every(([k, v]) => same(s[k], v));
const label = (s) => s ? `${s.name} (${s.kind}, ${s.district}${s.distanceKm != null ? `, ${s.distanceKm} km` : ''})` : 'nothing';

function judge(c, list) {
  const e = c.expect;
  const problems = [];
  if (e.first && !(list[0] && matches(list[0], e.first))) {
    problems.push(`first is ${label(list[0])}, want ${JSON.stringify(e.first)}`);
  }
  if (e.firstMaxKm != null && !(list[0]?.distanceKm <= e.firstMaxKm)) {
    problems.push(`first is ${label(list[0])}, want one within ${e.firstMaxKm} km`);
  }
  if (e.has) {
    const within = e.within ?? 10;
    const i = list.findIndex((s) => matches(s, e.has));
    if (i < 0 || i >= within) problems.push(`${JSON.stringify(e.has)} ${i < 0 ? 'missing' : `at #${i + 1}`}, want top ${within}; first is ${label(list[0])}`);
    else if (e.maxKm != null && !(list[i].distanceKm <= e.maxKm)) problems.push(`${label(list[i])} is beyond ${e.maxKm} km`);
  }
  if (e.noDistance && list.some((s) => s.distanceKm != null)) problems.push('distance shown for an IP-only location');
  return problems;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const lib = libDir();
  const file = path.join(lib, 'village-search.js');
  if (!existsSync(file)) throw new Error(`village-search.js not found in ${lib} (set ADDRESS_LIB)`);
  // In the backend image (pnpm deploy) node_modules/@cybercontrol/backend-address is a link into
  // node_modules/.pnpm, and the package's own dependencies (pg) sit next to the real folder, not
  // under the link. Resolve from the real path, as Node does for the import.
  const real = realpathSync(file);
  const { searchVillages } = await import(pathToFileURL(real).href);
  const pg = createRequire(real)('pg');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const maxMs = Number(process.env.CHECK_MAX_MS) || 0;
  let failed = 0;
  let pending = 0;
  const times = [];
  try {
    for (const c of CASES) {
      const t = performance.now();
      const list = await searchVillages(db, c.q, { district: c.district, state: c.state, near: CAFES[c.near] });
      const ms = Math.round(performance.now() - t);
      times.push(ms);
      const problems = judge(c, list);
      if (maxMs && ms > maxMs) problems.push(`took ${ms} ms, budget ${maxMs} ms`);
      let tag = problems.length ? 'FAIL' : 'ok  ';
      if (c.pending) tag = problems.length ? 'gap ' : 'NOW OK';
      console.log(`${tag} ${String(ms).padStart(5)} ms  ${c.name}: "${c.q}" near ${c.near}${c.district ? `, profile ${c.district}` : ''}`);
      for (const p of problems) console.log(`              ${p}`);
      if (c.pending) {
        pending++;
        if (!problems.length) console.log(`              known gap is fixed; make this a normal case (${c.pending})`);
        else console.log(`              known gap: ${c.pending}`);
      } else if (problems.length) failed++;
    }
  } finally {
    await db.end();
  }
  times.sort((a, b) => a - b);
  console.log(`\n${CASES.length - pending - failed} passed, ${failed} failed, ${pending} known gaps; slowest ${times.at(-1)} ms, median ${times[times.length >> 1]} ms`);
  if (failed) process.exitCode = 1;
}

// First line of the message only: it names the missing module or the failed connection, without
// the require stack.
main().catch((e) => {
  console.error('live check could not run:', [e?.code, String(e?.message ?? e).split('\n')[0]].filter(Boolean).join(' '));
  process.exitCode = 1;
});
