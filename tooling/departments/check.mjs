#!/usr/bin/env node
// Validates the department manifest against the real workspace.
//   node tooling/departments/check.mjs                 manifest + isolation checks
//   node tooling/departments/check.mjs --docs <base>   also require README updates for changed packages
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkDatabase } from './db.mjs';
import { departmentUnits, internalDeps, loadManifest, loadUnits, repoRoot, trackedFiles } from './lib.mjs';

const manifest = loadManifest();
const files = trackedFiles();
const units = loadUnits(files);
const errors = [];

// 1. Every unit is assigned exactly once (a shared unit may repeat across departments).
const owner = new Map();
for (const [name, dept] of Object.entries(manifest.departments)) {
  for (const dir of dept.units) {
    if (!units.has(dir)) errors.push(`${name}: unit ${dir} does not exist`);
    if (owner.has(dir)) errors.push(`${dir} is owned by both ${owner.get(dir)} and ${name}`);
    owner.set(dir, name);
  }
}
for (const dir of manifest.ownerOnly.units) {
  if (owner.has(dir)) errors.push(`${dir} is owner-only but also assigned to ${owner.get(dir)}`);
  owner.set(dir, 'owner-only');
}
for (const dir of units.keys()) {
  if (!owner.has(dir)) errors.push(`${dir} is not assigned to any department`);
}

// 2. A department may only depend on its own units or its declared shared units.
for (const [name, dept] of Object.entries(manifest.departments)) {
  const allowed = new Set(departmentUnits(dept));
  for (const dir of dept.units) {
    const unit = units.get(dir);
    if (!unit) continue;
    for (const dep of internalDeps(unit, units)) {
      if (!allowed.has(dep)) errors.push(`${name}: ${dir} depends on ${dep}, which is outside the department`);
    }
  }
  for (const dir of dept.sharedUnits ?? []) {
    const unit = units.get(dir);
    for (const dep of unit ? internalDeps(unit, units) : []) {
      if (!allowed.has(dep)) errors.push(`${name}: shared ${dir} depends on ${dep}, which is not exported`);
    }
  }
}

// 3. Relative imports must not leave the unit, except for declared root files.
const rx = /(?:from\s+|import\s*\(\s*|require\(\s*|import\s+)['"](\.[^'"]*)['"]/g;
for (const f of files) {
  if (!/\.(ts|tsx|js|mjs|cjs)$/.test(f) || /(^|\/)(dist|node_modules)\//.test(f) || /-bundle\.js$/.test(f)) continue;
  const unit = [...units.keys()].find((d) => f.startsWith(d + '/'));
  if (!unit) continue;
  const dept = Object.values(manifest.departments).find((d) => d.units.includes(unit));
  if (dept?.excludeFiles?.includes(f)) continue; // known violation, withheld from the export
  let text;
  try { text = fs.readFileSync(path.join(repoRoot, f), 'utf8'); } catch { continue; }
  for (const m of text.matchAll(rx)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
    if (target.startsWith(unit + '/') || target === unit) continue;
    const rootAllowed = dept?.rootFiles?.some((r) => target === r || target === r.replace(/\.ts$/, '') || target === r.replace(/\.ts$/, '.js'));
    const sharedAllowed = dept && departmentUnits(dept).some((u) => target.startsWith(u + '/'));
    if (!rootAllowed && !sharedAllowed) errors.push(`${f} imports ${m[1]} which leaves ${unit}`);
  }
}

// 4. Database ownership and declared cross-department table access.
errors.push(...checkDatabase(files, manifest));

// 5. Optional: changed package source requires a README change in the same diff.
const docsIdx = process.argv.indexOf('--docs');
if (docsIdx !== -1) {
  const base = process.argv[docsIdx + 1];
  const changed = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: repoRoot }).toString().split('\n').filter(Boolean);
  const skip = /(^|\n)\s*no-doc-impact:/i.test(process.env.PR_BODY ?? '');
  if (!skip) {
    for (const dir of units.keys()) {
      const src = changed.some((f) => f.startsWith(`${dir}/src/`) || f === `${dir}/package.json`);
      if (src && !changed.includes(`${dir}/README.md`)) {
        errors.push(`${dir}: source changed but README.md did not (add "no-doc-impact: <reason>" to the PR body if truly unaffected)`);
      }
    }
  }
}

if (errors.length) {
  console.error(`departments check failed (${errors.length}):`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`departments check ok: ${units.size} units, ${Object.keys(manifest.departments).length} departments`);
