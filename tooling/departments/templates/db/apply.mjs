#!/usr/bin/env node
// Applies the read-only shared snapshots, then this department's own migrations,
// to the local database from db/docker-compose.yml.
//   docker compose -f db/docker-compose.yml up -d
//   node db/apply.mjs
// "already exists" errors are expected when re-running and are ignored.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compose = path.join(root, 'db/docker-compose.yml');

function psql(sql) {
  return spawnSync(
    'docker',
    ['compose', '-f', compose, 'exec', '-T', 'postgres', 'psql', '-U', 'cybercontrol_app', '-d', 'cybercontrol', '-v', 'ON_ERROR_STOP=0'],
    { input: sql, encoding: 'utf8', maxBuffer: 1 << 26 },
  );
}

const shared = path.join(root, 'db/shared-schema');
const files = [
  ...(fs.existsSync(shared) ? fs.readdirSync(shared).filter((f) => f.endsWith('.sql')).sort().map((f) => `db/shared-schema/${f}`) : []),
  ...fs.readFileSync(path.join(root, 'db/migration-order.txt'), 'utf8').split('\n').filter(Boolean),
];

let failed = 0;
for (const rel of files) {
  const res = psql(fs.readFileSync(path.join(root, rel), 'utf8'));
  if (res.error) { console.error(`cannot run docker: ${res.error.message}`); process.exit(2); }
  const errors = (res.stderr || '').split('\n').filter((l) => /ERROR/.test(l) && !/already exists/.test(l));
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${rel}`);
  for (const e of errors) console.log('     ' + e.trim());
  failed += errors.length;
}
process.exit(failed ? 1 : 0);
