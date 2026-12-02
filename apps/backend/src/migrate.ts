/**
 * Apply pending SQL migrations, then exit. entrypoint.sh runs this before the API starts and
 * refuses to start the API if it fails, so new code never runs against an old schema.
 *   node dist/migrate.js            (inside the image: /app/dist/migrate.js, files in /app/migrations)
 *   MIGRATIONS_DIR=... node dist/migrate.js
 */
import { fileURLToPath } from 'node:url';
import { createPool, DATABASE_URL, runMigrations } from '@cybercontrol/backend-core';

const CONNECT_ATTEMPTS = 10;
const log = (msg: string) => console.log(`[Migrate] ${msg}`);

async function connect(pool: ReturnType<typeof createPool>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await pool.connect();
    } catch (err: any) {
      if (attempt >= CONNECT_ATTEMPTS) throw err;
      log(`database not reachable (${err?.message ?? err}), retry ${attempt}/${CONNECT_ATTEMPTS - 1} in 3s`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function main(): Promise<number> {
  if (!DATABASE_URL) {
    log('DATABASE_URL unset, skipped');
    return 0;
  }
  const dir = process.env.MIGRATIONS_DIR || fileURLToPath(new URL('../migrations', import.meta.url));
  const pool = createPool();
  try {
    const client = await connect(pool);
    try {
      const result = await runMigrations(client, { dir, log });
      if (result.status === 'skipped') log(`skipped: ${result.reason}`);
      else log(result.applied.length ? `applied ${result.applied.length}: ${result.applied.join(', ')}` : 'up to date');
      return 0;
    } finally {
      client.release();
    }
  } catch (err: any) {
    console.error(`[Migrate] ✗ ${err?.message ?? err}`);
    return 1;
  } finally {
    await pool.end().catch(() => {});
  }
}

process.exitCode = await main();
