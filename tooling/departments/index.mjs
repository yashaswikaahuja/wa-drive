#!/usr/bin/env node
// Regenerates the root AGENTS.md (owner copy): package-to-department index + working rules.
import fs from 'node:fs';
import path from 'node:path';
import { loadManifest, loadUnits, repoRoot } from './lib.mjs';

const manifest = loadManifest();
const units = loadUnits();
const rules = fs.readFileSync(path.join(repoRoot, 'tooling/departments/templates/RULES.md'), 'utf8');

const deptOf = new Map();
for (const [name, d] of Object.entries(manifest.departments)) for (const u of d.units) deptOf.set(u, name);
for (const u of manifest.ownerOnly.units) deptOf.set(u, 'owner-only');

const rows = [...units.values()]
  .sort((a, b) => a.dir.localeCompare(b.dir))
  .map((u) => {
    const desc = (u.pkg.description || '').replace(/\s+[^\x00-\x7F]+\s+/g, ' - ');
    return `| \`${u.dir}\` | ${deptOf.get(u.dir) ?? 'unassigned'} | ${desc} |`;
  });

const deptRows = Object.entries(manifest.departments).map(([name, d]) => {
  const shared = (d.sharedUnits ?? []).map((s) => `${s}`).join(', ');
  return `| ${name} | ${d.description}${shared ? ` (also receives read-only: ${shared})` : ''} |`;
});

fs.writeFileSync(path.join(repoRoot, 'AGENTS.md'), [
  '# CyberControl monorepo (owner copy)',
  '',
  'Turborepo with product surfaces in `apps/` and libraries in `packages/`. Developers and their agents work in department repos exported from this one, never here.',
  'Start with `docs/REPO-MAP.md` for the system picture and `architecture/` for the normative contracts.',
  '',
  '## Departments',
  '',
  '| Department | Scope |',
  '|------------|-------|',
  ...deptRows,
  '',
  'Owner-only (never exported): ' + manifest.ownerOnly.units.map((u) => `\`${u}\``).join(', ') + ', and ' + manifest.ownerOnly.paths.map((p) => `\`${p}\``).join(', ') + '.',
  '',
  '## Packages',
  '',
  '| Path | Department | Purpose |',
  '|------|------------|---------|',
  ...rows,
  '',
  '## Department repos',
  '',
  '```sh',
  'node tooling/departments/check.mjs                      # manifest and isolation checks',
  'node tooling/departments/readmes.mjs                    # create/refresh package READMEs',
  'node tooling/departments/index.mjs                      # regenerate this file',
  'node tooling/departments/export.mjs <dept|all> --out <dir> --git   # clean snapshot, no history, nothing pushed',
  '```',
  '',
  rules,
].join('\n'));
console.log('AGENTS.md written');
