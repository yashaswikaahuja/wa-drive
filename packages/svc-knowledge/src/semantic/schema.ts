import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db-adapter.js';

let ready: Promise<void> | null = null;

function migrationSql(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '../../../../apps/extension-service/migrations/005_pgvector_semantic.sql'),
    join(here, '../../../apps/extension-service/migrations/005_pgvector_semantic.sql'),
  ];
  for (const file of candidates) {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      /* next */
    }
  }
  throw new Error('005_pgvector_semantic.sql not found');
}

/** Bootstrap #367 tables. Safe to call more than once. */
export function ensureSemanticSchema(): Promise<void> {
  if (ready) return ready;
  const sql = migrationSql();
  ready = pool.query(sql).then(() => undefined).catch((error: Error) => {
    ready = null;
    throw error;
  });
  return ready;
}
