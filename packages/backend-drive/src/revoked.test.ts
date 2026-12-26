import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setPool } from '@cybercontrol/backend-core';
import { isDriveGrantError, markDriveRevoked, clearDriveRevoked, getDriveForWorkspace, checkDriveGrant } from './service.js';

// A Drive sign-in Google refused (invalid_grant) must read as "not connected" until the cafe
// links Drive again, instead of "Connected" while every upload fails.

let secrets: Record<string, string> = {};
const calls: { sql: string; params: any[] }[] = [];
setPool({
  async query(sql: string, params: any[] = []) {
    calls.push({ sql, params });
    if (/^\s*SELECT key, value FROM workspace_secrets/.test(sql)) {
      return { rows: Object.entries(secrets).map(([key, value]) => ({ key, value })) };
    }
    if (/INSERT INTO workspace_secrets[\s\S]*drive_revoked_at/.test(sql)) {
      // The guarded form (refreshToken given) inserts only while that token is still saved.
      const current = params.length < 3 || secrets.drive_refresh_token === params[2];
      const fresh = current && !secrets.drive_revoked_at;
      if (fresh) secrets.drive_revoked_at = params[1];
      return { rows: [], rowCount: fresh ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  },
} as any);

test('invalid_grant is recognised in the shapes googleapis throws', () => {
  assert.equal(isDriveGrantError(new Error('invalid_grant')), true);
  assert.equal(isDriveGrantError({ message: 'x', response: { data: { error: 'invalid_grant' } } }), true);
  assert.equal(isDriveGrantError(new Error('Request failed: invalid_grant (Token has been expired or revoked.)')), true);
  assert.equal(isDriveGrantError(new Error('Rate Limit Exceeded')), false);
  assert.equal(isDriveGrantError(new Error('socket hang up')), false);
  assert.equal(isDriveGrantError(undefined), false);
});

test('a revoked workspace gets no Drive client; a linked one does', async () => {
  secrets = { drive_refresh_token: 'r', drive_access_token: 'a' };
  assert.ok(await getDriveForWorkspace('ws-a'));
  await markDriveRevoked('ws-a');
  assert.ok(secrets.drive_revoked_at, 'mark saved');
  assert.equal(await getDriveForWorkspace('ws-a'), null);
});

test('marking twice keeps the first time and scopes to the workspace', async () => {
  secrets = { drive_refresh_token: 'r' };
  calls.length = 0;
  await markDriveRevoked('ws-b');
  const first = secrets.drive_revoked_at;
  await markDriveRevoked('ws-b');
  assert.equal(secrets.drive_revoked_at, first);
  for (const c of calls) assert.equal(c.params[0], 'ws-b');
  assert.ok(calls.every((c) => /ON CONFLICT\(workspace_id,key\) DO NOTHING/.test(c.sql)));
});

test('status answers revoked, and linking Drive again clears the mark', () => {
  const routes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'routes.ts'), 'utf8');
  const status = routes.slice(routes.indexOf("router.get('/status'"), routes.indexOf("router.get('/files/ws'"));
  assert.match(status, /drive_revoked_at/);
  assert.match(status, /connected: false, revoked: true/);
  const callback = routes.slice(routes.indexOf("router.get('/callback'"), routes.indexOf("router.get('/status'"));
  assert.match(callback, /clearDriveRevoked\(wsId\)/);
});

test('status check asks Google: a revoked sign-in is marked and reported at once', async () => {
  secrets = { drive_refresh_token: 'r' };
  const err = Object.assign(new Error('invalid_grant'), { response: { data: { error: 'invalid_grant' } } });
  const result = await checkDriveGrant('ws-live-1', 'r', async () => { throw err; });
  assert.equal(result, 'revoked');
  assert.ok(secrets.drive_revoked_at, 'revoked mark saved');
});

test('a working sign-in is ok, and the answer is reused for a minute', async () => {
  secrets = { drive_refresh_token: 'r' };
  let asked = 0;
  const ok = async () => { asked++; };
  assert.equal(await checkDriveGrant('ws-live-2', 'r', ok), 'ok');
  assert.equal(await checkDriveGrant('ws-live-2', 'r', ok), 'ok');
  assert.equal(asked, 1);
  assert.equal(secrets.drive_revoked_at, undefined);
});

test('a network error does not mark Drive revoked', async () => {
  secrets = { drive_refresh_token: 'r' };
  const result = await checkDriveGrant('ws-live-3', 'r', async () => { throw new Error('getaddrinfo ENOTFOUND oauth2.googleapis.com'); });
  assert.equal(result, 'unknown');
  assert.equal(secrets.drive_revoked_at, undefined);
});
test('checks started together for one workspace share one Google refresh', async () => {
  secrets = { drive_refresh_token: 'r' };
  let asked = 0;
  let release!: () => void;
  const slow = () => { asked++; return new Promise<void>((r) => { release = r; }); };
  const a = checkDriveGrant('ws-live-4', 'r', slow);
  const b = checkDriveGrant('ws-live-4', 'r', slow);
  release();
  assert.deepEqual(await Promise.all([a, b]), ['ok', 'ok']);
  assert.equal(asked, 1);
});

test('a check about the old sign-in does not revoke Drive linked again meanwhile', async () => {
  secrets = { drive_refresh_token: 'old' };
  const err = Object.assign(new Error('invalid_grant'), { response: { data: { error: 'invalid_grant' } } });
  let fail!: () => void;
  const pending = checkDriveGrant('ws-live-5', 'old', () => new Promise<void>((_, rej) => { fail = () => rej(err); }));
  // A second tab joins the same check.
  const joined = checkDriveGrant('ws-live-5', 'old', async () => { throw new Error('not asked'); });
  // An admin links Drive again: new token saved, mark cleared.
  secrets = { drive_refresh_token: 'new' };
  await clearDriveRevoked('ws-live-5');
  fail();
  assert.equal(await pending, 'unknown');
  assert.equal(await joined, 'unknown', 'the joined caller gets the same guarded answer');
  assert.equal(secrets.drive_revoked_at, undefined, 'new sign-in not marked revoked');
});