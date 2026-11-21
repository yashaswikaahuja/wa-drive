#!/usr/bin/env node
// Exports one department (or all) from the private monorepo as a clean snapshot.
//   node tooling/departments/export.mjs <department|all> --out <dir> [--git]
// - Only tracked files of the department's units are copied. No git history is
//   carried over, so old commits, deleted files and committed secrets cannot leak.
// - Nothing is pushed anywhere. Publishing the result is a separate, manual step.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  departmentUnits, isExcluded, loadManifest, loadUnits, repoRoot, trackedFiles,
} from './lib.mjs';
import { applyBlock, renderBlock } from './readmes.mjs';
import { migrationOwner, orderedMigrations, sharedSchema, stripCrossOwnerForeignKeys, tableOwners } from './db.mjs';

const args = process.argv.slice(2);
const target = args[0];
const outIdx = args.indexOf('--out');
const outRoot = outIdx !== -1 ? path.resolve(args[outIdx + 1]) : null;
const makeGit = args.includes('--git');
// Copybara records the monorepo revision itself (GitOrigin-RevId); a marker file would change on every commit.
const noMarker = args.includes('--no-marker');
if (!target || !outRoot) {
  console.error('usage: export.mjs <department|all> --out <dir> [--git] [--no-marker]');
  process.exit(2);
}

const manifest = loadManifest();
const allFiles = trackedFiles();
const units = loadUnits(allFiles);
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).toString().trim();
const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const names = target === 'all' ? Object.keys(manifest.departments) : [target];
const rules = fs.readFileSync(path.join(repoRoot, 'tooling/departments/templates/RULES.md'), 'utf8');

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function exportDepartment(name) {
  const dept = manifest.departments[name];
  if (!dept) throw new Error(`unknown department: ${name}`);
  const out = path.join(outRoot, name);
  if (fs.existsSync(out) && fs.readdirSync(out).length) {
    throw new Error(`${out} is not empty. Choose another --out, or remove it yourself first.`);
  }
  fs.mkdirSync(out, { recursive: true });

  const dirs = departmentUnits(dept);
  const scope = new Set(dirs);
  const skip = new Set(dept.excludeFiles ?? []);
  const copied = [];
  const migrationDest = manifest.database?.migrationDestinations?.[name];
  const migrationsOut = []; // repo-relative paths inside the export, in apply order
  for (const f of allFiles) {
    if (skip.has(f) || isExcluded(f, manifest)) continue;
    const isMigration = /^apps\/[^/]+\/migrations\/[^/]+\.sql$/.test(f);
    const migOwner = isMigration ? migrationOwner(f, manifest) : null;
    // A migration moved to another department's ownership is not shipped here.
    if (isMigration && migOwner !== name) continue;
    const inUnit = dirs.some((d) => f.startsWith(d + '/'));
    if (!inUnit && !dept.rootFiles.includes(f)) continue;
    const dest = path.join(out, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, f), dest);
    copied.push(f);
  }
  // Migrations owned by this department but stored under another department in the monorepo.
  for (const f of orderedMigrations(allFiles, manifest, name)) {
    if (dirs.some((d) => f.startsWith(d + '/'))) { migrationsOut.push(f); continue; }
    if (!migrationDest) throw new Error(`${name} owns ${f} but has no migrationDestinations entry`);
    const rel = `${migrationDest}/${path.posix.basename(f)}`;
    write(out, rel, stripCrossOwnerForeignKeys(fs.readFileSync(path.join(repoRoot, f), 'utf8'), name, tableOwners(allFiles, manifest).owners).sql);
    migrationsOut.push(rel);
    copied.push(rel);
  }

  // Database: owned tables, read-only snapshots of shared tables, and a local dev database.
  const { owners } = tableOwners(allFiles, manifest);
  const ownedTables = [...owners].filter(([, o]) => o === name).map(([t]) => t).sort();
  const shared = sharedSchema(allFiles, manifest, name);
  const accessMap = manifest.database?.access?.[name] ?? {};
  for (const s of shared) {
    const header = [
      `-- READ-ONLY snapshot of tables owned by "${s.owner}": ${s.tables.join(', ')}.`,
      '-- Lets you run this department locally. Do not edit. To change these tables, open an issue for the owner.',
      '-- Foreign keys are removed here; the owner enforces them in the real database.',
      ...(s.skipped.length ? ['-- NOT INCLUDED (conditional blocks): ' + s.skipped.join('; ')] : []),
      ...(s.missing.length ? ['-- NO DDL FOUND (created by the owner at runtime): ' + s.missing.join(', ')] : []),
      '',
    ];
    write(out, `db/shared-schema/${s.owner}.sql`, header.join('\n') + '\n' + s.statements.join('\n\n') + '\n');
  }
  write(out, 'db/migration-order.txt', migrationsOut.join('\n') + '\n');
  const dbName = manifest.database?.names?.[name] ?? `cc_${name.replace(/-/g, '_')}`;
  const sub = (s) => s.replaceAll('__DB_NAME__', dbName);
  write(out, 'db/docker-compose.yml', sub(fs.readFileSync(path.join(repoRoot, 'tooling/departments/templates/db/docker-compose.yml'), 'utf8')));
  write(out, 'db/apply.mjs', sub(fs.readFileSync(path.join(repoRoot, 'tooling/departments/templates/db/apply.mjs'), 'utf8')));
  const accessRows = Object.entries(accessMap).map(([t, mode]) => `| \`${t}\` | ${owners.get(t)} | ${mode} |`);
  const dbSection = [
    '## Database',
    '',
    `Each department has its own PostgreSQL database. This repository's database is \`${dbName}\` (set it as \`DATABASE_URL\`). It owns the tables below and reaches a few tables in other departments' databases.`,
    '',
    `**Tables this department owns** (you may change them through migrations in this repo): ${ownedTables.length ? ownedTables.map((t) => `\`${t}\``).join(', ') : 'none'}.`,
    '',
    accessRows.length ? '**Tables in other departments\' databases** (declared access only). You cannot join them with your own tables. In deployment, get the data through the owner (API or a read-only connection they provide). Their DDL is in `db/shared-schema/` as a local development stub:' : '**Tables owned by others:** none.',
    '',
    ...(accessRows.length ? ['| Table | Owner | Your access |', '|-------|-------|-------------|', ...accessRows, ''] : []),
    'Rules: add migrations only for tables you own. Never alter a shared snapshot. If you need a new table or column from another department, open an issue describing the data you need.',
    '',
    'Local database: `docker compose -f db/docker-compose.yml up -d`, then `node db/apply.mjs`.',
    '',
  ].join('\n');
  write(out, 'db/README.md', dbSection.replace('## Database', '# Database'));
  const hasDb = ownedTables.length > 0 || accessRows.length > 0;
  if (!hasDb) fs.rmSync(path.join(out, 'db'), { recursive: true, force: true });

  // Shared packages sometimes run steps that only exist in their owner's repo.
  for (const [dir, scripts] of Object.entries(dept.scriptOverrides ?? {})) {
    const file = path.join(out, dir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    pkg.scripts = { ...pkg.scripts, ...scripts };
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  }

  // Package READMEs, scoped so they never mention packages that were not exported.
  const scopedFiles = copied;
  for (const dir of dirs) {
    const unit = units.get(dir);
    const file = path.join(out, dir, 'README.md');
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const owned = dept.units.includes(dir);
    const next = applyBlock(existing, unit, renderBlock(unit, units, scopedFiles, scope, owned ? name : `${name} (shared, owned elsewhere: read-only)`));
    if (next != null) write(out, `${dir}/README.md`, next);
  }

  const rows = dirs.map((d) => {
    const u = units.get(d);
    const desc = (u.pkg.description || '').replace(/\s+[^\x00-\x7F]+\s+/g, ' - ');
    const shared = dept.units.includes(d) ? '' : ' (shared, read-only)';
    return `| \`${d}\` | \`${u.name}\` | ${desc}${shared} |`;
  });

  write(out, 'AGENTS.md', [
    `# ${name}`,
    '',
    dept.description,
    '',
    'This repository is one department of the CyberControl system. It contains only the code for this department. Other parts of the system are not available here by design.',
    '',
    '## Packages',
    '',
    '| Path | Package | Purpose |',
    '|------|---------|---------|',
    ...rows,
    '',
    'Each package has a `README.md` with its dependencies, entry points and rules. Read it before editing the package.',
    '',
    hasDb ? dbSection : '',
    rules,
  ].join('\n'));

  write(out, 'README.md', [
    `# CyberControl ${name}`,
    '',
    dept.description,
    '',
    '## Getting started',
    '',
    '```sh',
    'pnpm install',
    'pnpm typecheck',
    'pnpm test',
    '```',
    '',
    'Working rules and the package list are in [AGENTS.md](AGENTS.md).',
    '',
    '## Needing something from another department',
    '',
    'Open an issue that describes the contract you need (inputs, outputs, errors). Do not copy their code.',
    '',
  ].join('\n'));

  write(out, 'package.json', JSON.stringify({
    name: `cybercontrol-${name}`,
    private: true,
    version: '0.0.0',
    description: dept.description,
    scripts: { build: 'turbo run build', test: 'turbo run test', typecheck: 'turbo run typecheck', 'check:readmes': 'node tooling/check-readmes.mjs origin/main' },
    devDependencies: rootPkg.devDependencies,
    engines: rootPkg.engines,
    packageManager: rootPkg.packageManager,
  }, null, 2) + '\n');
  write(out, 'pnpm-workspace.yaml', [
    'packages:',
    "  - 'packages/*'",
    "  - 'apps/*'",
    'onlyBuiltDependencies:',
    '  - esbuild',
    '  - sharp',
    '  - bcrypt',
    '',
  ].join('\n'));
  for (const f of ['turbo.json', '.gitignore']) {
    if (fs.existsSync(path.join(repoRoot, f))) fs.copyFileSync(path.join(repoRoot, f), path.join(out, f));
  }
  write(out, 'tooling/check-readmes.mjs', fs.readFileSync(path.join(repoRoot, 'tooling/departments/templates/check-readmes.mjs'), 'utf8'));
  write(out, '.github/workflows/ci.yml', [
    `name: ci`,
    'on: [pull_request]',
    'jobs:',
    '  check:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '        with: { fetch-depth: 0 }',
    '      - uses: pnpm/action-setup@v4',
    '      - uses: actions/setup-node@v4',
    '        with: { node-version: 22, cache: pnpm }',
    '      - run: pnpm install --no-frozen-lockfile',
    '      - run: pnpm typecheck',
    '      - run: pnpm test',
    '      - run: node tooling/check-readmes.mjs origin/${{ github.base_ref }}',
    '        env:',
    '          PR_BODY: ${{ github.event.pull_request.body }}',
    '',
  ].join('\n'));
  write(out, 'docs/contracts/README.md', '# Contracts\n\nDescribe each interface this department shares with another one (HTTP routes, WSS messages, shared types): owner, shape, errors, and who consumes it.\n');
  write(out, 'docs/decisions/README.md', '# Decisions\n\nOne short file per decision future developers would ask "why" about: context, decision, consequences.\n');
  write(out, 'docs/handoff/README.md', '# Handoff notes\n\nOne file per unfinished issue: `<issue-number>.md` with what is done, what is left, the branch, and gotchas.\n');
  const dirtyTree = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repoRoot, encoding: 'utf8' }).trim() !== '';
  if (!noMarker) write(out, 'EXPORTED_FROM', `monorepo commit ${sha}${dirtyTree ? ' (dirty working tree)' : ''}\nexported ${new Date().toISOString()}\n`);

  // Leak report: names of other departments' packages that still appear in the export.
  const foreign = [...units.keys()].filter((d) => !scope.has(d));
  const leaks = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '.git') walk(p); continue; }
      if (!/\.(ts|tsx|js|mjs|json|md|yml|yaml)$/.test(e.name) || /-bundle\.js$/.test(e.name)) continue;
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      for (const d of foreign) {
        const n = units.get(d).name;
        if (text.includes(d + '/') || text.includes(`"${n}"`) || text.includes(`'${n}'`)) leaks.push(`${path.relative(out, p)} mentions ${d}`);
      }
    }
  };
  walk(out);
  fs.writeFileSync(path.join(outRoot, `${name}.leak-report.txt`), leaks.join('\n') + (leaks.length ? '\n' : ''));

  if (makeGit) {
    const git = (...a) => execFileSync('git', a, { cwd: out, stdio: 'pipe' }).toString();
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=CyberControl export', '-c', 'user.email=export@cybercontrol.invalid', 'commit', '-q', '-m', `Initial snapshot of ${name} from monorepo ${sha.slice(0, 8)}`);
  }
  console.log(`${name}: ${copied.length} files, ${dirs.length} packages, ${leaks.length} foreign references -> ${out}`);
}

for (const name of names) exportDepartment(name);
