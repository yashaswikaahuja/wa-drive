#!/usr/bin/env node
// Creates or refreshes the generated block of each package README.
//   node tooling/departments/readmes.mjs          write to the monorepo
// The block between the markers is derived from package.json and the workspace
// graph, so it cannot drift. Everything outside the markers is human-written and
// is never touched. New READMEs get a "Purpose and rules" stub to fill in.
import fs from 'node:fs';
import path from 'node:path';
import { departmentUnits, internalDeps, loadManifest, loadUnits, repoRoot, trackedFiles } from './lib.mjs';

export const START = '<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->';
export const END = '<!-- generated:end -->';

function exportKeys(pkg) {
  const ex = pkg.exports;
  if (!ex) return pkg.main ? [pkg.main] : [];
  return Object.keys(ex).map((k) => (k === '.' ? '.' : k));
}

function srcDirs(dir, files) {
  const set = new Set();
  for (const f of files) {
    const m = f.match(new RegExp(`^${dir}/src/([^/]+)/`));
    if (m) set.add(m[1] + '/');
  }
  return [...set].sort();
}

/**
 * @param scope set of unit dirs the reader may know about (null = whole monorepo)
 * @param deptName department label to print
 */
export function renderBlock(unit, units, files, scope, deptName) {
  const visible = (d) => !scope || scope.has(d);
  const deps = internalDeps(unit, units).filter(visible);
  const usedBy = [...units.values()]
    .filter((u) => visible(u.dir) && internalDeps(u, units).includes(unit.dir))
    .map((u) => u.dir);
  const exportsList = exportKeys(unit.pkg);
  const scripts = Object.keys(unit.pkg.scripts ?? {}).filter((s) => ['build', 'test', 'typecheck', 'dev', 'start'].includes(s));
  const lines = [
    START,
    `- **Package:** \`${unit.name}\` (${unit.dir.startsWith('apps/') ? 'app' : 'library'})`,
    deptName ? `- **Department:** ${deptName}` : null,
    `- **Depends on:** ${deps.length ? deps.map((d) => `\`${d}\``).join(', ') : 'no other workspace packages'}`,
    `- **Used by:** ${usedBy.length ? usedBy.map((d) => `\`${d}\``).join(', ') : 'nothing in this repo'}`,
    exportsList.length
      ? `- **Entry points:** ${exportsList.slice(0, 12).map((e) => `\`${e}\``).join(', ')}${exportsList.length > 12 ? `, and ${exportsList.length - 12} more` : ''}`
      : null,
    scripts.length ? `- **Scripts:** ${scripts.map((s) => `\`${s}\``).join(', ')}` : null,
    srcDirs(unit.dir, files).length ? `- **Source folders:** ${srcDirs(unit.dir, files).map((d) => `\`src/${d}\``).join(', ')}` : null,
    END,
  ].filter(Boolean);
  return lines.join('\n');
}

export function applyBlock(existing, unit, block) {
  if (existing == null) {
    return [
      `# ${unit.name}`,
      '',
      unit.pkg.description ? unit.pkg.description.replace(/\s+[^\x00-\x7F]+\s+/g, ' - ') : '',
      '',
      block,
      '',
      '## Purpose and rules',
      '',
      '_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._',
      '',
    ].join('\n');
  }
  if (existing.includes(START) && existing.includes(END)) {
    return existing.replace(new RegExp(`${START.replace(/[()]/g, '\\$&')}[\\s\\S]*?${END}`), block);
  }
  return existing; // hand-written README without markers: leave alone
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('readmes.mjs')) {
  const files = trackedFiles();
  const units = loadUnits(files);
  const manifest = loadManifest();
  const deptOf = new Map();
  for (const [name, d] of Object.entries(manifest.departments)) for (const u of d.units) deptOf.set(u, name);
  for (const u of manifest.ownerOnly.units) deptOf.set(u, 'owner-only');
  let created = 0;
  let refreshed = 0;
  for (const unit of units.values()) {
    const file = path.join(repoRoot, unit.dir, 'README.md');
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const next = applyBlock(existing, unit, renderBlock(unit, units, files, null, deptOf.get(unit.dir)));
    if (next !== existing) {
      fs.writeFileSync(file, next);
      existing == null ? created++ : refreshed++;
    }
  }
  console.log(`readmes: ${created} created, ${refreshed} refreshed`);
}
