import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadMigrations,
  MigrationError,
  migrationChecksum,
  parseBaseline,
  planMigrations,
  runMigrations,
  type MigrationClient,
  type MigrationFile,
} from './migrations.js';

const file = (name: string, sql = 'SELECT 1;'): MigrationFile => ({ name, sql, checksum: migrationChecksum(sql) });
const BASELINE = new Set(['001_initial.sql', '025_last.sql', 'forms.sql']);

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'cc-migrations-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

/** Records every statement; answers the probe and the applied-list query from the given state. */
function fakeClient(opts: { schema?: boolean; applied?: { name: string; checksum: string }[]; failOn?: string } = {}) {
  const calls: string[] = [];
  const applied = [...(opts.applied ?? [])];
  const client: MigrationClient = {
    async query(text: string, params?: unknown[]) {
      calls.push(params?.length ? `${text} ${JSON.stringify(params)}` : text);
      if (text.startsWith('SELECT to_regclass')) return { rows: [{ t: opts.schema === false ? null : 'workspaces' }] };
      if (text.startsWith('SELECT name, checksum')) return { rows: applied };
      if (opts.failOn && text.includes(opts.failOn)) throw new Error('relation "nope" does not exist');
      if (text.startsWith('INSERT INTO schema_migrations')) applied.push({ name: String(params![0]), checksum: String(params![1]) });
      return { rows: [] };
    },
  };
  return { client, calls, applied };
}

test('baseline list ignores comments and blank lines', () => {
  assert.deepEqual([...parseBaseline('# header\n001_a.sql\r\n\n  forms.sql  # seed\n')], ['001_a.sql', 'forms.sql']);
});

test('baseline files never run; new files run in number order', () => {
  const plan = planMigrations(
    [file('001_initial.sql'), file('1000_d.sql'), file('027_b.sql'), file('026_a.sql'), file('forms.sql')],
    BASELINE,
    [],
  );
  assert.deepEqual(plan.pending.map((f) => f.name), ['026_a.sql', '027_b.sql', '1000_d.sql']);
});

test('applied files are not run again', () => {
  const a = file('026_a.sql');
  const plan = planMigrations([a, file('027_b.sql')], BASELINE, [{ name: a.name, checksum: a.checksum }]);
  assert.deepEqual(plan.pending.map((f) => f.name), ['027_b.sql']);
  assert.deepEqual(plan.warnings, []);
});

test('badly named, low-numbered, duplicate and transaction-controlling files are all reported', () => {
  assert.throws(
    () =>
      planMigrations(
        [
          file('wa_extra.sql'),
          file('024_late.sql'),
          file('026_a.sql'),
          file('026_b.sql'),
          file('027_tx.sql', 'BEGIN;\nALTER TABLE t ADD COLUMN c int;\nCOMMIT;'),
          file('028_idx.sql', 'CREATE INDEX CONCURRENTLY i ON t (c);'),
        ],
        BASELINE,
        [],
      ),
    (err: unknown) => {
      assert.ok(err instanceof MigrationError);
      for (const needle of ['wa_extra.sql', '024_late.sql: number must be above 025', '026_b.sql: number already used by 026_a.sql', '027_tx.sql: controls its own transaction', '028_idx.sql: uses CONCURRENTLY']) {
        assert.match(err.message, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      }
      return true;
    },
  );
});

test('a plpgsql function body (BEGIN ... END;) is allowed', () => {
  const sql = 'CREATE FUNCTION f() RETURNS trigger AS $$\nBEGIN\n  RETURN NEW;\nEND;\n$$ LANGUAGE plpgsql;';
  assert.equal(planMigrations([file('026_fn.sql', sql)], BASELINE, []).pending.length, 1);
});

test('an edited applied file and a recorded file that is gone only warn', () => {
  const plan = planMigrations(
    [file('026_a.sql', 'SELECT 2;')],
    BASELINE,
    [
      { name: '026_a.sql', checksum: migrationChecksum('SELECT 1;') },
      { name: '030_removed.sql', checksum: 'x' },
    ],
  );
  assert.equal(plan.pending.length, 0);
  assert.equal(plan.warnings.length, 2);
  assert.match(plan.warnings[0], /026_a\.sql changed after it was applied/);
  assert.match(plan.warnings[1], /030_removed\.sql is recorded as applied but the file is gone/);
});

test('checksum ignores Windows line endings', () => {
  assert.equal(migrationChecksum('SELECT 1;\r\nSELECT 2;\r\n'), migrationChecksum('SELECT 1;\nSELECT 2;\n'));
});

test('a folder without baseline.txt is refused', () => {
  const dir = folder({ '001_initial.sql': 'SELECT 1;' });
  try {
    assert.throws(() => loadMigrations(dir), /baseline\.txt is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runner applies each new file in its own transaction and records it, under the lock', async () => {
  const dir = folder({
    'baseline.txt': '001_initial.sql\n',
    '001_initial.sql': 'CREATE TABLE workspaces (id int);',
    '002_add_col.sql': 'ALTER TABLE workspaces ADD COLUMN c int;',
    '003_index.sql': 'CREATE INDEX i ON workspaces (c);',
  });
  try {
    const { client, calls, applied } = fakeClient();
    const result = await runMigrations(client, { dir });
    assert.deepEqual(result, { status: 'done', applied: ['002_add_col.sql', '003_index.sql'] });
    assert.deepEqual(applied.map((a) => a.name), ['002_add_col.sql', '003_index.sql']);
    const kinds = calls.map((c) => c.split(/\s/)[0]);
    assert.deepEqual(kinds, [
      'SELECT', // probe
      'SELECT', // lock
      'CREATE', // schema_migrations
      'SELECT', // applied list
      'BEGIN', 'ALTER', 'INSERT', 'COMMIT',
      'BEGIN', 'CREATE', 'INSERT', 'COMMIT',
      'SELECT', // unlock
    ]);
    assert.ok(!calls.some((c) => c.includes('CREATE TABLE workspaces')), 'baseline file must not run');
    assert.match(calls[1], /pg_advisory_lock/);
    assert.match(calls.at(-1)!, /pg_advisory_unlock/);

    // Second boot: nothing left to do.
    const again = fakeClient({ applied });
    assert.deepEqual(await runMigrations(again.client, { dir }), { status: 'done', applied: [] });
    assert.ok(!again.calls.includes('BEGIN'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing file is rolled back, not recorded, stops the run and releases the lock', async () => {
  const dir = folder({
    'baseline.txt': '001_initial.sql\n',
    '002_bad.sql': 'ALTER TABLE nope ADD COLUMN c int;',
    '003_next.sql': 'SELECT 3;',
  });
  try {
    const { client, calls, applied } = fakeClient({ failOn: 'ALTER TABLE nope' });
    await assert.rejects(runMigrations(client, { dir }), /002_bad\.sql failed and was rolled back: relation "nope" does not exist/);
    assert.deepEqual(applied, []);
    assert.ok(calls.includes('ROLLBACK'));
    assert.ok(!calls.includes('SELECT 3;'), 'later files must not run');
    assert.match(calls.at(-1)!, /pg_advisory_unlock/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a database without the Hub schema is left alone', async () => {
  const dir = folder({ 'baseline.txt': '', '002_a.sql': 'ALTER TABLE workspaces ADD COLUMN c int;' });
  try {
    const { client, calls } = fakeClient({ schema: false });
    const result = await runMigrations(client, { dir });
    assert.equal(result.status, 'skipped');
    assert.equal(calls.length, 1, 'only the probe runs: no lock, no schema_migrations table');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bad files fail even when the database would be skipped', async () => {
  const dir = folder({ 'baseline.txt': '', 'oops.sql': 'SELECT 1;' });
  try {
    const { client, calls } = fakeClient({ schema: false });
    await assert.rejects(runMigrations(client, { dir }), MigrationError);
    assert.equal(calls.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Hub's own migrations folder is valid and fully covered by its baseline", () => {
  const dir = fileURLToPath(new URL('../../../apps/backend/migrations', import.meta.url));
  const { files, baseline } = loadMigrations(dir);
  assert.ok(files.length > 0);
  for (const f of files) {
    if (!baseline.has(f.name)) assert.match(f.name, /^\d{3,}_[a-z0-9_]+\.sql$/, `${f.name} is not in the baseline`);
  }
  assert.doesNotThrow(() => planMigrations(files, baseline, []));
});
