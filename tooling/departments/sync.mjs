#!/usr/bin/env node
// Two-way sync between the private monorepo (parent) and the department repos (children).
//
//   node tooling/departments/sync.mjs status <dept|all> --repo <dir> | --workdir <dir>
//   node tooling/departments/sync.mjs push   <dept|all> ...   monorepo -> department repo(s)
//   node tooling/departments/sync.mjs pull   <dept|all> ...   department repo(s) -> monorepo
//
// Where the department checkouts live:
//   --repo <dir>      one checkout (single department only)
//   --workdir <dir>   a folder holding one checkout per department, named after the GitHub repo
//                     (manifest departments.<name>.remote). Missing ones are cloned with `gh`.
//
// Modes (default is a dry run that only prints the plan):
//   --apply           write the changes into the target working tree
//   --pr              apply, then branch + commit + push + open a pull request in the target repo
//   --base <sha>      override the baseline commit (default: the sha in the department's EXPORTED_FROM)
//   --allow-dirty     push from a monorepo working tree with uncommitted changes
//   --allow-unmerged  push a monorepo commit that is not yet on origin/master
//
// How it works: both directions use the baseline export (the department as exported at the commit
// recorded in EXPORTED_FROM) as the common ancestor of a three-way merge.
//   push: changes = fresh export of the monorepo minus baseline; merged into the department repo.
//   pull: changes = department repo minus baseline; merged into the monorepo, only inside that
//         department's own units.
// Push is all-or-nothing: with any conflict nothing is written, so the baseline never skips a change.
// Pull applies every clean change and reports the conflicts. Nothing ever lands on main directly.
// Department repos are untrusted input: their files are read as data and never executed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { isExcluded, loadManifest, repoRoot } from './lib.mjs';

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
const cmd = argv[0];
const flagsWithValue = new Set(['--repo', '--workdir', '--base']);
const positional = argv.filter((a, i) => i > 0 && !a.startsWith('--') && !flagsWithValue.has(argv[i - 1]));
const target = positional[0];
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const has = (f) => argv.includes(f);
const pr = has('--pr');
const apply = has('--apply') || pr;
const usage = () => { console.error('usage: sync.mjs <status|push|pull> <department|all> (--repo <dir> | --workdir <dir>) [--apply] [--pr] [--base <sha>] [--allow-dirty] [--allow-unmerged]'); process.exit(2); };
if (!['status', 'push', 'pull'].includes(cmd) || !target) usage();

const manifest = loadManifest();
const names = target === 'all' ? Object.keys(manifest.departments) : [target];
for (const n of names) if (!manifest.departments[n]) { console.error(`unknown department ${n}. Known: ${Object.keys(manifest.departments).join(', ')}`); process.exit(2); }
if (target === 'all' && !val('--workdir')) { console.error('"all" needs --workdir'); process.exit(2); }
if (!val('--repo') && !val('--workdir')) usage();
if (val('--repo') && names.length > 1) usage();

// ------------------------------------------------------------------ helpers
// Files that must never be imported from a department checkout: the export exclusions (env files, dist, logs, ...)
// plus any real .env (templates such as .env.example are fine).
const ignoredForSync = (p) => isExcluded(p, manifest) || (/(^|\/)\.env(\.|$)/.test(p) && !/(example|sample|template)/.test(p));
const run = (cwd, bin, ...a) => execFileSync(bin, a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const git = (cwd, ...a) => run(cwd, 'git', ...a);

function listFiles(root) {
  const out = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.set(path.relative(root, p).split(path.sep).join('/'), p);
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}
// Windows checkouts may differ only in line endings; those are not real changes.
const isText = (b) => !b.includes(0);
const norm = (b) => (isText(b) ? Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n')) : b);
const eq = (a, b) => Buffer.compare(norm(a), norm(b)) === 0;
const read = (f) => fs.readFileSync(f);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dept-sync-'));
const cleanups = [() => fs.rmSync(scratch, { recursive: true, force: true })];

function merge3(ours, base, theirs) {
  if (!isText(ours) || !isText(base) || !isText(theirs)) return null;
  const d = fs.mkdtempSync(path.join(scratch, 'm-'));
  fs.writeFileSync(path.join(d, 'o'), norm(ours));
  fs.writeFileSync(path.join(d, 'b'), norm(base));
  fs.writeFileSync(path.join(d, 't'), norm(theirs));
  const r = spawnSync('git', ['merge-file', '-p', path.join(d, 'o'), path.join(d, 'b'), path.join(d, 't')], { maxBuffer: 1 << 28 });
  if (r.status !== 0) return null;
  return ours.includes('\r\n') ? Buffer.from(r.stdout.toString('utf8').replace(/\n/g, '\r\n')) : r.stdout;
}

/** The department as exported at a given monorepo commit (built from a throwaway worktree). */
const baselineCache = new Map();
function exportAt(dept, sha) {
  const key = `${dept}@${sha}`;
  if (baselineCache.has(key)) return baselineCache.get(key);
  try { git(repoRoot, 'cat-file', '-e', `${sha}^{commit}`); } catch { throw new Error(`baseline commit ${sha} is not in this repository. Run git fetch first.`); }
  const wt = path.join(scratch, `wt-${baselineCache.size}`);
  git(repoRoot, 'worktree', 'add', '--detach', '-f', wt, sha);
  cleanups.push(() => { try { git(repoRoot, 'worktree', 'remove', '--force', wt); } catch { /* already gone */ } });
  const exp = path.join(wt, 'tooling/departments/export.mjs');
  if (!fs.existsSync(exp)) throw new Error(`commit ${sha} has no department tooling`);
  const out = path.join(scratch, `base-${baselineCache.size}`);
  const r = spawnSync('node', [exp, dept, '--out', out], { cwd: wt, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`baseline export failed:\n${r.stderr || r.stdout}`);
  const files = listFiles(path.join(out, dept));
  baselineCache.set(key, files);
  return files;
}

/** The department as exported from the monorepo as it is now. */
function exportNow(dept) {
  const out = path.join(scratch, `now-${dept}`);
  const r = spawnSync('node', [path.join(repoRoot, 'tooling/departments/export.mjs'), dept, '--out', out], { cwd: repoRoot, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`export failed:\n${r.stderr || r.stdout}`);
  return listFiles(path.join(out, dept));
}

function baselineSha(dept, repoDir) {
  if (val('--base')) return val('--base');
  const marker = path.join(repoDir, 'EXPORTED_FROM');
  if (!fs.existsSync(marker)) throw new Error(`${repoDir} has no EXPORTED_FROM. Pass --base <monorepo commit>.`);
  const text = fs.readFileSync(marker, 'utf8');
  if (/dirty/.test(text)) console.warn(`warning: ${dept} was exported from an uncommitted tree, so the baseline may be inexact.`);
  const sha = /monorepo commit ([0-9a-f]{7,40})/.exec(text)?.[1];
  if (!sha) throw new Error(`cannot read the baseline commit from ${marker}`);
  return sha;
}

/**
 * Three-way plan. `source` holds the new version, `base` the common ancestor, `targetRoot` the
 * place the change lands. `classify(p)` returns null to include a path or a category to report it.
 */
function plan(source, base, targetRoot, classify) {
  const res = { apply: [], review: [], conflicts: [], manual: [], outside: [] };
  const changes = [];
  for (const [p, f] of source) {
    if (p === 'EXPORTED_FROM') continue;
    if (!base.has(p)) changes.push({ p, kind: 'added' });
    else if (!eq(read(f), read(base.get(p)))) changes.push({ p, kind: 'modified' });
  }
  for (const p of base.keys()) if (p !== 'EXPORTED_FROM' && !source.has(p)) changes.push({ p, kind: 'deleted' });

  for (const c of changes) {
    const { p } = c;
    if (p.split('/').includes('..') || path.isAbsolute(p)) { res.outside.push(`${p} (unsafe path)`); continue; }
    const cls = classify(p);
    if (cls?.category) { res[cls.category].push(cls.note ? `${p} (${cls.note})` : p); continue; }
    const dest = path.join(targetRoot, p);
    const exists = fs.existsSync(dest);
    const ours = exists ? read(dest) : null;
    const theirs = c.kind === 'deleted' ? null : read(source.get(p));
    const was = c.kind === 'added' ? null : read(base.get(p));
    const e = { ...c, dest, note: cls?.review ? 'needs owner review' : '' };
    if (c.kind === 'added') {
      if (!exists) e.action = { write: theirs };
      else if (eq(ours, theirs)) continue;
      else { res.conflicts.push(`${p}: added on one side, but the other already has different content`); continue; }
    } else if (c.kind === 'deleted') {
      if (!exists) continue;
      if (eq(ours, was)) e.action = { remove: true };
      else { res.conflicts.push(`${p}: deleted on one side, changed on the other`); continue; }
    } else {
      if (!exists) { res.conflicts.push(`${p}: changed on one side, deleted on the other`); continue; }
      if (eq(ours, theirs)) continue;
      if (eq(ours, was)) e.action = { write: theirs };
      else {
        const merged = merge3(ours, was, theirs);
        if (merged) e.action = { write: merged, merged: true };
        else { res.conflicts.push(`${p}: both sides changed the same lines`); continue; }
      }
    }
    (e.note ? res.review : res.apply).push(e);
  }
  res.total = changes.length;
  return res;
}

function writePlan(res) {
  for (const e of [...res.apply, ...res.review]) {
    if (e.action.remove) fs.rmSync(e.dest, { force: true });
    else { fs.mkdirSync(path.dirname(e.dest), { recursive: true }); fs.writeFileSync(e.dest, e.action.write); }
  }
}

function report(title, res) {
  const line = (e) => `  ${e.kind.padEnd(8)} ${e.p}${e.action?.merged ? ' (merged)' : ''}${e.note ? '  <- ' + e.note : ''}`;
  console.log(`# ${title}  (${res.total} changed files)`);
  const sect = (t, items, fmt = (x) => '  ' + x) => { if (items.length) console.log(`${t} (${items.length})\n${items.map(fmt).join('\n')}`); };
  sect('Will apply', res.apply, line);
  sect('Will apply, owner must review', res.review, line);
  sect('Conflicts (resolve by hand)', res.conflicts);
  sect('Manual port needed', res.manual);
  sect('Not synced (generated files, CI, root config, other departments)', res.outside);
  if (!res.apply.length && !res.review.length && !res.conflicts.length && !res.manual.length) console.log('Nothing to sync.');
  console.log('');
}

// ------------------------------------------------------------------ locating checkouts
function checkout(dept) {
  if (val('--repo')) return path.resolve(val('--repo'));
  const remote = manifest.departments[dept].remote;
  if (!remote) throw new Error(`${dept}: no "remote" in departments.json`);
  const dir = path.join(path.resolve(val('--workdir')), remote.split('/')[1]);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    run(repoRoot, 'gh', 'repo', 'clone', remote, dir);
  } else if (!git(dir, 'status', '--porcelain') && git(dir, 'branch', '--show-current') === 'main') {
    git(dir, 'pull', '--ff-only');
  }
  return dir;
}

// ------------------------------------------------------------------ push: monorepo -> department
function monorepoGuard() {
  const dirty = git(repoRoot, 'status', '--porcelain', '--untracked-files=no');
  if (dirty && !has('--allow-dirty')) throw new Error('The monorepo working tree has uncommitted changes, so the export would not match a commit. Commit them or pass --allow-dirty.');
  if (!has('--allow-unmerged')) {
    try { git(repoRoot, 'fetch', '-q', 'origin', 'master'); } catch { /* offline */ }
    try { git(repoRoot, 'merge-base', '--is-ancestor', 'HEAD', 'origin/master'); }
    catch { throw new Error('HEAD is not on origin/master. Departments should only receive merged code. Merge first, or pass --allow-unmerged.'); }
  }
}

function doPush(dept) {
  const dir = checkout(dept);
  if (apply && git(dir, 'status', '--porcelain')) throw new Error(`${dir} has uncommitted changes. Commit or stash them first.`);
  const sha = baselineSha(dept, dir);
  const now = exportNow(dept);
  const head = git(repoRoot, 'rev-parse', 'HEAD');
  if (sha === head && !has('--allow-dirty')) { console.log(`# push ${dept}: already at ${head.slice(0, 8)}\n`); return; }
  const res = plan(now, exportAt(dept, sha), dir, () => null);
  report(`push ${dept}: monorepo ${head.slice(0, 8)} -> ${path.basename(dir)} (baseline ${sha.slice(0, 8)})`, res);
  if (!apply) return;
  if (res.conflicts.length) { console.error(`Nothing written: ${res.conflicts.length} conflict(s). Pull the department's changes into the monorepo first, or resolve them in the department repo, then push again.\n`); process.exitCode = 1; return; }
  writePlan(res);
  fs.copyFileSync(now.get('EXPORTED_FROM'), path.join(dir, 'EXPORTED_FROM'));
  if (!pr) { console.log(`Written to ${dir}. Review with git diff, then commit.\n`); return; }
  const branch = `sync/monorepo-${head.slice(0, 8)}`;
  git(dir, 'switch', '-c', branch);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `sync: monorepo ${head.slice(0, 8)}`);
  git(dir, 'push', '-u', 'origin', branch);
  const body = `Automated push from the private monorepo at \`${head}\`.\n\nChanged files: ${res.apply.length + res.review.length}. Baseline was \`${sha.slice(0, 8)}\`. Merge this to receive the latest code and docs.`;
  console.log(run(dir, 'gh', 'pr', 'create', '--head', branch, '--title', `sync: monorepo ${head.slice(0, 8)}`, '--body', body) + '\n');
}

// ------------------------------------------------------------------ pull: department -> monorepo
function doPull(dept) {
  const spec = manifest.departments[dept];
  const dir = checkout(dept);
  const sha = baselineSha(dept, dir);
  // Same exclusions as the export (env files, dist, logs, ...): ignored or untracked local files must never be imported.
  const theirs = new Map([...listFiles(dir)].filter(([p]) => !ignoredForSync(p)));
  const base = exportAt(dept, sha);
  const moved = Object.entries(manifest.database?.migrationOwners ?? {}).filter(([, o]) => o === dept).map(([f]) => path.posix.basename(f));
  const dest = manifest.database?.migrationDestinations?.[dept];
  const sensitive = (p) => /(^|\/)(package\.json|pnpm-lock\.yaml|Dockerfile[^/]*|\.npmrc)$/.test(p) || /(^|\/)\.github\//.test(p);
  const classify = (p) => {
    if (dest && p.startsWith(dest + '/') && moved.includes(path.posix.basename(p))) return { category: 'manual', note: 'a migration this department owns but the monorepo keeps elsewhere, and the export removed its cross-database foreign keys; port it by hand' };
    if (!spec.units.some((u) => p.startsWith(u + '/'))) return { category: 'outside' };
    if (spec.excludeFiles?.includes(p)) return { category: 'outside', note: 'withheld file' };
    return sensitive(p) ? { review: true } : null;
  };
  // Only files that already existed in the baseline export or new files inside our units count.
  const res = plan(theirs, base, repoRoot, classify);
  report(`pull ${dept}: ${path.basename(dir)} -> monorepo (baseline ${sha.slice(0, 8)})`, res);
  if (!apply) return;
  if (git(repoRoot, 'status', '--porcelain', '--untracked-files=no')) throw new Error('The monorepo working tree has uncommitted changes. Commit or stash them, and run from a clean branch.');
  const n = res.apply.length + res.review.length;
  if (!n) return;
  let branch = null;
  if (pr) { branch = `sync/${dept}-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}`; git(repoRoot, 'switch', '-c', branch); }
  writePlan(res);
  if (!pr) { console.log(`Applied ${n} files. Review with git diff, run node tooling/departments/check.mjs, then commit on a branch.\n`); if (res.conflicts.length || res.manual.length) process.exitCode = 1; return; }
  git(repoRoot, 'add', '-A');
  git(repoRoot, 'commit', '-q', '-m', `sync: changes from ${dept} department repo`);
  git(repoRoot, 'push', '-u', 'origin', branch);
  const body = `Changes made in the ${dept} department repo (\`${manifest.departments[dept].remote ?? dir}\`), merged into the monorepo.\n\nFiles: ${n}. Baseline \`${sha.slice(0, 8)}\`. Owner review needed for: ${res.review.map((e) => e.p).join(', ') || 'none'}.\nNot applied: ${res.conflicts.length} conflict(s), ${res.manual.length} manual port(s).`;
  console.log(run(repoRoot, 'gh', 'pr', 'create', '--base', 'master', '--head', branch, '--title', `sync: changes from ${dept}`, '--body', body) + '\n');
  if (res.conflicts.length || res.manual.length) process.exitCode = 1;
}

// ------------------------------------------------------------------ status
function doStatus(dept) {
  const dir = checkout(dept);
  const sha = baselineSha(dept, dir);
  const base = exportAt(dept, sha);
  const head = git(repoRoot, 'rev-parse', 'HEAD');
  const out = plan(exportNow(dept), base, dir, () => null);
  const inn = plan(new Map([...listFiles(dir)].filter(([p]) => !ignoredForSync(p))), base, repoRoot, (p) => (manifest.departments[dept].units.some((u) => p.startsWith(u + '/')) ? null : { category: 'outside' }));
  const n = (r) => r.apply.length + r.review.length;
  console.log(`${dept.padEnd(18)} baseline ${sha.slice(0, 8)}  monorepo ${head.slice(0, 8)}  to push: ${n(out)} files${out.conflicts.length ? ` (${out.conflicts.length} conflicts)` : ''}  to pull: ${n(inn)} files${inn.conflicts.length ? ` (${inn.conflicts.length} conflicts)` : ''}`);
}

// ------------------------------------------------------------------ main
try {
  if (cmd === 'push') monorepoGuard();
  for (const d of names) {
    try { ({ push: doPush, pull: doPull, status: doStatus })[cmd](d); }
    catch (e) { console.error(`${d}: ${e.message}`); process.exitCode = 1; }
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  for (const c of cleanups.reverse()) c();
}
