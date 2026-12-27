// setWorkspaceProfilePolicy passes its values in the INSERT's column order. From #365 until
// Dec 2026 it passed the user id where allow_mcp_profile_read goes, so every save failed in
// Postgres ("invalid input syntax for type boolean") and Settings showed privacy_storage_error.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.DATABASE_URL ||= 'postgresql://unused@127.0.0.1:1/unused';
const here = dirname(fileURLToPath(import.meta.url));
// Inside the package, so the bundle's external pg resolves from its node_modules.
const dir = mkdtempSync(join(here, '.policy-test-'));
const entry = join(dir, 'entry.ts');
const path = (f: string) => JSON.stringify(join(here, f).replace(/\\/g, '/'));
writeFileSync(entry, `export { setWorkspaceProfilePolicy } from ${path('service.ts')};\nexport { pool } from ${path('../db/db.ts')};\n`);
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['pg'] });
const mod: any = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });
const { setWorkspaceProfilePolicy, pool } = mod;

const calls: { sql: string; params: any[] }[] = [];
pool.query = async (sql: string, params: any[] = []) => {
  calls.push({ sql, params });
  if (/INSERT INTO workspace_privacy_policies/.test(sql)) {
    const cols = sql.match(/\(([^)]*)\)\s*VALUES/)![1].split(',').map((c) => c.trim());
    const row: any = {};
    cols.forEach((c, i) => { if (params[i] !== undefined) row[c] = params[i]; });
    // What Postgres would reject: anything but a boolean in the boolean column.
    assert.equal(typeof row.allow_mcp_profile_read, 'boolean', 'allow_mcp_profile_read gets the boolean');
    return { rows: [{ allowMcpProfileRead: row.allow_mcp_profile_read, updatedAt: new Date(0), updatedBy: row.updated_by }] };
  }
  return { rows: [] };
};

const userId = '00000000-0000-4000-8000-000000000001';
const on = await setWorkspaceProfilePolicy('w1', userId, true);
assert.equal(on.allowMcpProfileRead, true);
assert.equal(on.updatedBy, userId, 'updated_by gets the user id');
assert.equal(calls.some((c) => /UPDATE privacy_consents/.test(c.sql)), false, 'turning on revokes nothing');

const off = await setWorkspaceProfilePolicy('w1', userId, false);
assert.equal(off.allowMcpProfileRead, false);
assert.equal(calls.some((c) => /UPDATE privacy_consents SET revoked_at/.test(c.sql)), true, 'turning off revokes MCP consents');

await pool.end?.().catch?.(() => {});
console.log('PRIVACY_POLICY_SAVE_OK');
