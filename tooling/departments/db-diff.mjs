#!/usr/bin/env node
// Database diff between the monorepo and the department split.
//   node tooling/departments/db-diff.mjs                    ownership matrix (table x department)
//   node tooling/departments/db-diff.mjs <dept>             what <dept> owns, may touch, and cannot see
//   node tooling/departments/db-diff.mjs --drift <exports>  compare exported db/ files with a fresh render
//   node tooling/departments/db-diff.mjs --links           cross-database links the code still has (need an API or second connection)
//   node tooling/departments/db-diff.mjs --provision        SQL that creates one database and one login role per department
//   add --json for machine output
import fs from 'node:fs';
import path from 'node:path';
import { sharedSchema, tableOwners, tableUsage } from './db.mjs';
import { loadManifest, trackedFiles } from './lib.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const driftIdx = args.indexOf('--drift');
const driftDir = driftIdx >= 0 ? args[driftIdx + 1] : null;
const dept = args.find((a, i) => !a.startsWith('--') && (driftIdx < 0 || i !== driftIdx + 1));

const manifest = loadManifest();
const names = manifest.database?.names ?? {};
const files = trackedFiles();
const depts = Object.keys(manifest.departments);
const { owners } = tableOwners(files, manifest);
const usage = tableUsage(files, manifest, owners.keys());
const access = manifest.database?.access ?? {};

/** owner = full, read/write = declared access, none = table is not in that department's repo. */
function level(table, d) {
  if (owners.get(table) === d) return 'owner';
  return access[d]?.[table] ?? 'none';
}

const tables = [...owners.keys()].sort();
const view = (d) => ({
  owns: tables.filter((t) => level(t, d) === 'owner'),
  write: tables.filter((t) => level(t, d) === 'write'),
  read: tables.filter((t) => level(t, d) === 'read'),
  hidden: tables.filter((t) => level(t, d) === 'none'),
});

function matrix() {
  const rows = tables.map((t) => ({ table: t, owner: owners.get(t) ?? '?', ...Object.fromEntries(depts.map((d) => [d, level(t, d)])) }));
  if (json) return console.log(JSON.stringify(rows, null, 2));
  const sym = { owner: 'OWNER', write: 'rw', read: 'r', none: '-' };
  console.log(['table', ...depts.map((d) => names[d] ? d + ' [' + names[d] + ']' : d)].join(' | '));
  console.log(['---', ...depts.map(() => '---')].join(' | '));
  for (const r of rows) console.log([r.table, ...depts.map((d) => sym[r[d]])].join(' | '));
  console.log(`\n${tables.length} tables. Orphans (owner unknown): ${tables.filter((t) => !owners.get(t)).join(', ') || 'none'}`);
}

function one(d) {
  if (!depts.includes(d)) { console.error(`unknown department ${d}. Known: ${depts.join(', ')}`); process.exit(2); }
  const v = view(d);
  const unused = [...v.read, ...v.write].filter((t) => !usage.get(d)?.has(t));
  if (json) return console.log(JSON.stringify({ department: d, ...v, declaredButUnused: unused }, null, 2));
  console.log(`# ${d}  database: ${names[d] ?? 'none (owns no tables)'}`);
  console.log(`owns (${v.owns.length}):  ${v.owns.join(', ') || '-'}`);
  console.log(`write (${v.write.length}): ${v.write.join(', ') || '-'}`);
  console.log(`read (${v.read.length}):  ${v.read.join(', ') || '-'}`);
  console.log(`hidden (${v.hidden.length}): ${v.hidden.join(', ') || '-'}`);
  if (unused.length) console.log(`\ndeclared but no code uses them: ${unused.join(', ')}`);
}

function drift(dir) {
  const problems = [];
  for (const d of depts) {
    const root = path.join(dir, d);
    if (!fs.existsSync(root)) { problems.push(`${d}: export folder missing (${root})`); continue; }
    const want = new Map(sharedSchema(files, manifest, d).map((s) => [`${s.owner}.sql`, s]));
    const folder = path.join(root, 'db/shared-schema');
    const have = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.sql')) : [];
    for (const f of have) if (!want.has(f)) problems.push(`${d}: db/shared-schema/${f} should not exist (access removed)`);
    for (const [f, s] of want) {
      if (!have.includes(f)) { problems.push(`${d}: db/shared-schema/${f} is missing`); continue; }
      const text = fs.readFileSync(path.join(folder, f), 'utf8');
      const body = s.statements.join('\n\n');
      if (!text.includes(body)) problems.push(`${d}: db/shared-schema/${f} differs from the owner's current migrations`);
    }
    for (const t of tables.filter((x) => level(x, d) === 'none')) {
      const hit = have.some((f) => new RegExp(`\\b${t}\\b`).test(fs.readFileSync(path.join(folder, f), 'utf8')));
      if (hit) problems.push(`${d}: leaks DDL for table ${t} it has no access to`);
    }
  }
  if (json) return console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`db drift ok: ${depts.length} exports match the monorepo`);
}

function links() {
  const rows = [];
  for (const [d, byTable] of usage) {
    for (const [t, use] of byTable) {
      if (owners.get(t) === d) continue;
      rows.push({ from: `${d} (${names[d] ?? 'no db'})`, to: `${owners.get(t)} (${names[owners.get(t)]})`, table: t, mode: use.write ? 'read+write' : 'read', files: [...use.files] });
    }
  }
  if (json) return console.log(JSON.stringify(rows, null, 2));
  console.log('Code that crosses a database boundary after the split. Each needs an owner API call or a second connection:\n');
  for (const r of rows) console.log(`${r.from} -> ${r.to}: ${r.table} [${r.mode}]\n    ${r.files.join('\n    ')}`);
  console.log(`\n${rows.length} cross-database links.`);
}

function provision() {
  const out = ['-- Run as a superuser. One database and one login role per department.', '-- Set real passwords from your secret store; never commit them.', ''];
  for (const [d, db] of Object.entries(names)) {
    const role = `${db}_app`;
    out.push(`CREATE ROLE ${role} LOGIN PASSWORD :'${role}_password';`, `CREATE DATABASE ${db} OWNER ${role};`, `REVOKE CONNECT ON DATABASE ${db} FROM PUBLIC;`);
    out.push(`-- ${d}: owns ${tables.filter((t) => owners.get(t) === d).length} tables`, '');
  }
  console.log(out.join('\n'));
}

if (args.includes('--links')) links();
else if (args.includes('--provision')) provision();
else if (driftDir) drift(path.resolve(driftDir));
else if (dept) one(dept);
else matrix();
