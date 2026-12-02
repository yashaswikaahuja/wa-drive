import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * SQL migration runner for the Hub database.
 *
 * Files listed in `baseline.txt` were applied by hand before this runner existed. The runner
 * never executes them; on a database that already has the schema it only applies newer files.
 * Every other `*.sql` file must be named `NNN_name.sql` with a number above the highest baseline
 * number. Each one runs once, inside its own transaction, and is recorded in `schema_migrations`.
 */

export interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigration {
  name: string;
  checksum: string | null;
}

export interface MigrationPlan {
  pending: MigrationFile[];
  warnings: string[];
}

export type MigrateResult =
  | { status: 'skipped'; reason: string }
  | { status: 'done'; applied: string[] };

/** The one connection the runner uses; the advisory lock and each transaction need the same session. */
export interface MigrationClient {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export class MigrationError extends Error {}

export const BASELINE_FILE = 'baseline.txt';
/** Arbitrary constant; any other runner of this schema takes the same lock. */
export const MIGRATION_LOCK_KEY = 4_217_390_101;
/** A table every initialised Hub database has (001_initial.sql). */
const SCHEMA_PROBE = 'public.workspaces';

const NEW_NAME = /^(\d{3,})_[a-z0-9_]+\.sql$/;
const LEADING_NUMBER = /^(\d+)_/;
// The runner owns the transaction. CONCURRENTLY cannot run inside one.
// (`END;` is left out: it closes every plpgsql function body.)
const FORBIDDEN = [
  { re: /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\s*;/im, why: 'controls its own transaction' },
  { re: /\bCONCURRENTLY\b/i, why: 'uses CONCURRENTLY, which cannot run inside a transaction' },
];

export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

/** One file name per line; `#` starts a comment. */
export function parseBaseline(text: string): Set<string> {
  const names = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line) names.add(line);
  }
  return names;
}

/** Read every `*.sql` file and the baseline list from a migrations folder. */
export function loadMigrations(dir: string): { files: MigrationFile[]; baseline: Set<string> } {
  const baselinePath = path.join(dir, BASELINE_FILE);
  // Without the list every hand-applied file would look new and be run again.
  if (!existsSync(baselinePath)) throw new MigrationError(`${baselinePath} is missing`);
  const baseline = parseBaseline(readFileSync(baselinePath, 'utf8'));
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      const sql = readFileSync(path.join(dir, name), 'utf8');
      return { name, sql, checksum: migrationChecksum(sql) };
    });
  return { files, baseline };
}

/**
 * Decide which files still have to run. Throws a MigrationError that lists every badly named or
 * unsafe new file, so a mistake fails the deploy before anything touches the database.
 */
export function planMigrations(
  files: MigrationFile[],
  baseline: Set<string>,
  applied: AppliedMigration[],
): MigrationPlan {
  const problems: string[] = [];
  const warnings: string[] = [];
  const baselineMax = Math.max(
    0,
    ...[...baseline].map((name) => Number(LEADING_NUMBER.exec(name)?.[1] ?? 0)),
  );
  const seenNumbers = new Map<number, string>();
  const fresh: MigrationFile[] = [];

  for (const file of files) {
    if (baseline.has(file.name)) continue;
    const match = NEW_NAME.exec(file.name);
    if (!match) {
      problems.push(`${file.name}: new migrations must be named NNN_lowercase_name.sql`);
      continue;
    }
    const number = Number(match[1]);
    if (number <= baselineMax) {
      problems.push(`${file.name}: number must be above ${String(baselineMax).padStart(3, '0')}, the last baseline migration`);
    }
    const other = seenNumbers.get(number);
    if (other) problems.push(`${file.name}: number already used by ${other}`);
    seenNumbers.set(number, file.name);
    for (const rule of FORBIDDEN) {
      if (rule.re.test(file.sql)) problems.push(`${file.name}: ${rule.why}`);
    }
    fresh.push(file);
  }
  if (problems.length) throw new MigrationError(`invalid migrations:\n  ${problems.join('\n  ')}`);

  const done = new Map(applied.map((row) => [row.name, row.checksum]));
  const onDisk = new Set(files.map((f) => f.name));
  for (const file of fresh) {
    const recorded = done.get(file.name);
    if (recorded && recorded !== file.checksum) {
      warnings.push(`${file.name} changed after it was applied; the change is not re-run. Add a new migration instead.`);
    }
  }
  for (const name of done.keys()) {
    if (!onDisk.has(name)) warnings.push(`${name} is recorded as applied but the file is gone`);
  }
  const byNumber = (a: MigrationFile, b: MigrationFile) =>
    Number(NEW_NAME.exec(a.name)![1]) - Number(NEW_NAME.exec(b.name)![1]);
  return { pending: fresh.filter((f) => !done.has(f.name)).sort(byNumber), warnings };
}

/**
 * Apply pending migrations from `dir` through one connection.
 * Skips a database that has no Hub schema yet (CI smoke tests, a new local database before
 * scripts/apply-local-migrations.sh), because new files assume the baseline tables exist.
 */
export async function runMigrations(
  client: MigrationClient,
  opts: { dir: string; log?: (msg: string) => void },
): Promise<MigrateResult> {
  const log = opts.log ?? (() => {});
  const { files, baseline } = loadMigrations(opts.dir);
  planMigrations(files, baseline, []); // reject bad files before touching the database

  const probe = await client.query('SELECT to_regclass($1) AS t', [SCHEMA_PROBE]);
  if (!probe.rows[0]?.t) {
    return { status: 'skipped', reason: `${SCHEMA_PROBE} does not exist; the baseline schema has not been applied` };
  }

  await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_KEY]);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query('SELECT name, checksum FROM schema_migrations');
    const plan = planMigrations(files, baseline, rows as AppliedMigration[]);
    for (const w of plan.warnings) log(`warning: ${w}`);

    const applied: string[] = [];
    for (const file of plan.pending) {
      log(`applying ${file.name}`);
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file.name, file.checksum]);
        await client.query('COMMIT');
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        throw new MigrationError(`${file.name} failed and was rolled back: ${err?.message ?? err}`);
      }
      applied.push(file.name);
    }
    return { status: 'done', applied };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_KEY]).catch(() => {});
  }
}
