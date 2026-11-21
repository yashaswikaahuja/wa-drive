import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function loadManifest() {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, 'tooling/departments/departments.json'), 'utf8'));
}

export function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, maxBuffer: 1 << 29 })
    .toString()
    .split('\0')
    .filter(Boolean);
}

/** Every apps/* and packages/* directory that has a package.json. */
export function loadUnits(files = trackedFiles()) {
  const units = new Map();
  for (const f of files) {
    const m = f.match(/^((?:apps|packages)\/[^/]+)\/package\.json$/);
    if (!m) continue;
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, f), 'utf8'));
    units.set(m[1], { dir: m[1], name: pkg.name, pkg });
  }
  return units;
}

export function internalDeps(unit, units) {
  const byName = new Map([...units.values()].map((u) => [u.name, u.dir]));
  const declared = {
    ...unit.pkg.dependencies,
    ...unit.pkg.devDependencies,
    ...unit.pkg.peerDependencies,
  };
  return Object.keys(declared).filter((n) => byName.has(n)).map((n) => byName.get(n));
}

export function departmentUnits(dept) {
  return [...dept.units, ...(dept.sharedUnits ?? [])];
}

export function isExcluded(file, manifest) {
  return manifest.excludeFromExport.some((p) => new RegExp(p).test(file));
}
