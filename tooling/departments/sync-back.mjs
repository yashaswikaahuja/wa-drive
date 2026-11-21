#!/usr/bin/env node
// Brings changes made in a department repo back into the private monorepo.
//   node tooling/departments/sync-back.mjs <department> --repo <department checkout>            dry run
//   node tooling/departments/sync-back.mjs <department> --repo <department checkout> --apply    write to the working tree
//   optional: --base <monorepo commit>   baseline export (default: the sha in the repo's EXPORTED_FROM)
//
// How it works: re-export the department from the baseline commit, diff that against the department
// repo to find what the department changed, then three-way merge each change into the current monorepo
// file. Only files inside the department's own units are ever written. Everything else is reported.
// The department repo is untrusted input: its files are read as data and never executed.
// Nothing is committed. Apply on a branch, review `git diff`, then open a PR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadManifest, repoRoot } from './lib.mjs';

const args = process.argv.slice(2);
const dept = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--repo' && args[args.indexOf(a) - 1] !== '--base');
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const repoDir = val('--repo') && path.resolve(val('--repo'));
const apply = args.includes('--apply');
if (!dept || !repoDir) { console.error('usage: sync-back.mjs <department> --repo <dir> [--apply] [--base <sha>]'); process.exit(2); }

const manifest = loadManifest();
const spec = manifest.departments[dept];
if (!spec) { console.error(`unknown department ${dept}. Known: ${Object.keys(manifest.departments).join(', ')}`); process.exit(2); }
if (!fs.existsSync(repoDir)) { console.error(`${repoDir} does not exist`); process.exit(2); }

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();

// ------------------------------------------------------------ baseline
let base = val('--base');
if (!base) {
  const marker = path.join(repoDir, 'EXPORTED_FROM');
  if (!fs.existsSync(marker)) { console.error('EXPORTED_FROM is missing. Pass --base <monorepo commit>.'); process.exit(2); }
  const text = fs.readFileSync(marker, 'utf8');
  base = /monorepo commit ([0-9a-f]{7,40})/.exec(text)?.[1];
  if (/dirty/.test(text)) console.warn('warning: that export was made from a working tree with uncommitted changes, so the baseline may be inexact.');
}
if (!base) { console.error('could not read the baseline commit'); process.exit(2); }
try { git(repoRoot, 'cat-file', '-e', `${base}^{commit}`); } catch { console.error(`baseline commit ${base} is not in this repository. Fetch it first.`); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-back-'));
const wt = path.join(tmp, 'wt');
const baseOut = path.join(tmp, 'base');
let cleanup = () => {};
try {
  git(repoRoot, 'worktree', 'add', '--detach', '-f', wt, base);
  cleanup = () => { try { git(repoRoot, 'worktree', 'remove', '--force', wt); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); };
  const exp = path.join(wt, 'tooling/departments/export.mjs');
  if (!fs.existsSync(exp)) throw new Error(`baseline ${base} has no department tooling`);
  const r = spawnSync('node', [exp, dept, '--out', baseOut], { cwd: wt, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`baseline export failed:\n${r.stderr || r.stdout}`);

  // ---------------------------------------------------------- diff dept repo vs baseline export
  const list = (root) => {
    const out = new Map();
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === '.git' || e.name === 'node_modules') continue;
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) walk(p);
        else out.set(path.relative(root, p).split(path.sep).join('/'), p);
      }
    };
    walk(root);
    return out;
  };
  const theirs = list(repoDir);
  const baseFiles = list(path.join(baseOut, dept));
  // Windows checkouts may differ only in line endings; those are not real changes.
  const norm = (buf) => (buf.includes(0) ? buf : Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')));
  const eq = (a, b) => Buffer.compare(norm(a), norm(b)) === 0;
  const same = (a, b) => eq(fs.readFileSync(a), fs.readFileSync(b));
  const changes = [];
  for (const [p, f] of theirs) {
    if (!baseFiles.has(p)) changes.push({ p, kind: 'added' });
    else if (!same(f, baseFiles.get(p))) changes.push({ p, kind: 'modified' });
  }
  for (const p of baseFiles.keys()) if (!theirs.has(p)) changes.push({ p, kind: 'deleted' });

  // ---------------------------------------------------------- classify
  const ownUnits = spec.units;
  const unitOf = (p) => ownUnits.find((u) => p.startsWith(u + '/'));
  const moved = Object.entries(manifest.database?.migrationOwners ?? {}).filter(([, o]) => o === dept).map(([f]) => path.posix.basename(f));
  const dest = manifest.database?.migrationDestinations?.[dept];
  const sensitive = (p) => /(^|\/)(package\.json|pnpm-lock\.yaml|\.github\/|Dockerfile[^/]*|\.npmrc)$/.test(p) || /(^|\/)\.github\//.test(p);
  const plan = { apply: [], review: [], conflicts: [], manual: [], outside: [] };

  const isText = (buf) => !buf.includes(0);
  for (const c of changes) {
    const { p } = c;
    if (p.split('/').includes('..') || path.isAbsolute(p)) { plan.outside.push(`${p} (unsafe path)`); continue; }
    if (dest && p.startsWith(dest + '/') && moved.includes(path.posix.basename(p))) { plan.manual.push(`${p} (migration owned by ${dept} but stored in another unit in the monorepo; port it by hand, the export removed cross-database foreign keys)`); continue; }
    if (!unitOf(p)) { plan.outside.push(p); continue; }
    if (spec.excludeFiles?.includes(p)) { plan.outside.push(`${p} (withheld file)`); continue; }
    const mono = path.join(repoRoot, p);
    const exists = fs.existsSync(mono);
    const entry = { ...c, mono, note: sensitive(p) ? 'needs owner review' : '' };
    const theirsBuf = c.kind === 'deleted' ? null : fs.readFileSync(theirs.get(p));
    const baseBuf = c.kind === 'added' ? null : fs.readFileSync(baseFiles.get(p));
    const oursBuf = exists ? fs.readFileSync(mono) : null;

    if (c.kind === 'added') {
      if (!exists) entry.action = { write: theirsBuf };
      else if (eq(oursBuf, theirsBuf)) continue;
      else { plan.conflicts.push(`${p}: added in ${dept} but already exists in the monorepo with different content`); continue; }
    } else if (c.kind === 'deleted') {
      if (!exists) continue;
      if (eq(oursBuf, baseBuf)) entry.action = { remove: true };
      else { plan.conflicts.push(`${p}: deleted in ${dept} but changed in the monorepo since the baseline`); continue; }
    } else {
      if (!exists) { plan.conflicts.push(`${p}: modified in ${dept} but no longer exists in the monorepo`); continue; }
      if (eq(oursBuf, theirsBuf)) continue;
      if (eq(oursBuf, baseBuf)) entry.action = { write: theirsBuf };
      else if (isText(oursBuf) && isText(baseBuf) && isText(theirsBuf)) {
        const d = path.join(tmp, 'merge');
        fs.mkdirSync(d, { recursive: true });
        fs.writeFileSync(path.join(d, 'ours'), norm(oursBuf));
        fs.writeFileSync(path.join(d, 'base'), norm(baseBuf));
        fs.writeFileSync(path.join(d, 'theirs'), norm(theirsBuf));
        const m = spawnSync('git', ['merge-file', '-p', path.join(d, 'ours'), path.join(d, 'base'), path.join(d, 'theirs')], { encoding: 'buffer', maxBuffer: 1 << 28 });
        if (m.status === 0) entry.action = { write: oursBuf.includes('\r\n') ? Buffer.from(m.stdout.toString('utf8').replace(/\n/g, '\r\n')) : m.stdout, merged: true };
        else { plan.conflicts.push(`${p}: both the monorepo and ${dept} changed the same lines`); continue; }
      } else { plan.conflicts.push(`${p}: binary file changed on both sides`); continue; }
    }
    (entry.note ? plan.review : plan.apply).push(entry);
  }

  // ---------------------------------------------------------- report
  const line = (e) => `  ${e.kind.padEnd(8)} ${e.p}${e.action?.merged ? ' (merged)' : ''}${e.note ? '  <- ' + e.note : ''}`;
  console.log(`# sync-back ${dept}  (baseline ${base.slice(0, 8)}, ${changes.length} changed files in the department repo)\n`);
  const sect = (title, items, fmt = (x) => '  ' + x) => { if (items.length) console.log(`${title} (${items.length})\n${items.map(fmt).join('\n')}\n`); };
  sect('Will apply', plan.apply, line);
  sect('Will apply, owner must review', plan.review, line);
  sect('Conflicts (not applied; resolve by hand)', plan.conflicts);
  sect('Manual port needed', plan.manual);
  sect('Outside this department\'s units (ignored: generated files, CI, root config)', plan.outside);

  if (!apply) { console.log('Dry run. Re-run with --apply to write these into the monorepo working tree.'); }
  else {
    const dirty = git(repoRoot, 'status', '--porcelain', '--untracked-files=no');
    if (dirty) { console.error('Refusing to apply: the monorepo working tree has uncommitted changes. Commit or stash them, and use a new branch.'); process.exitCode = 1; }
    else {
      for (const e of [...plan.apply, ...plan.review]) {
        if (e.action.remove) fs.rmSync(e.mono);
        else { fs.mkdirSync(path.dirname(e.mono), { recursive: true }); fs.writeFileSync(e.mono, e.action.write); }
      }
      console.log(`Applied ${plan.apply.length + plan.review.length} files. Review with \`git diff\`, run \`node tooling/departments/check.mjs\`, then commit on a branch.`);
      if (plan.conflicts.length || plan.manual.length) process.exitCode = 1;
    }
  }
} finally {
  cleanup();
}
