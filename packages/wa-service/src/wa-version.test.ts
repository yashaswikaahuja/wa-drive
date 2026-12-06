import test from 'node:test';
import assert from 'node:assert/strict';
import { createVersionResolver, parseVersion, REFRESH_MIN_GAP_MS, VERSION_TTL_MS, type WaVersion } from './wa-version.ts';

const LIVE: WaVersion = [2, 3000, 1057588976];
const REPO: WaVersion = [2, 3000, 1050000000];
const BUNDLED: WaVersion = [2, 3000, 1043857760];
const ok = (version: WaVersion) => async () => ({ version, isLatest: true });
// What Baileys returns when its fetch fails: the bundled version, isLatest false, no throw.
const stale = async () => ({ version: BUNDLED, isLatest: false, error: { message: 'Request failed with status code 404' } });
const quiet = { log: () => {} };

test('web.whatsapp.com wins over the Baileys repo', async () => {
  const r = createVersionResolver({ ...quiet, sources: [{ name: 'web', fetch: ok(LIVE) }, { name: 'repo', fetch: ok(REPO) }] });
  assert.deepEqual(await r.get(), LIVE);
});

test('a source returning the bundled version with isLatest false is skipped (the 405 cause)', async () => {
  const r = createVersionResolver({ ...quiet, sources: [{ name: 'web', fetch: stale }, { name: 'repo', fetch: ok(REPO) }] });
  assert.deepEqual(await r.get(), REPO);
});

test('all sources failing gives undefined (Baileys default), never the stale bundled value as "latest"', async () => {
  const r = createVersionResolver({ ...quiet, sources: [{ name: 'web', fetch: stale }, { name: 'repo', fetch: async () => { throw new Error('down'); } }] });
  assert.equal(await r.get(), undefined);
});

test('the last good version is reused when the sources later fail', async () => {
  let t = 0;
  let up = true;
  const r = createVersionResolver({ ...quiet, now: () => t, sources: [{ name: 'web', fetch: async () => (up ? ok(LIVE)() : stale()) }] });
  assert.deepEqual(await r.get(), LIVE);
  up = false;
  t += VERSION_TTL_MS + 1;
  assert.deepEqual(await r.get(), LIVE);
});

test('sessions share one fetch within the TTL', async () => {
  let calls = 0;
  const r = createVersionResolver({ ...quiet, now: () => 0, sources: [{ name: 'web', fetch: async () => { calls++; return { version: LIVE, isLatest: true }; } }] });
  await Promise.all(Array.from({ length: 14 }, () => r.get()));
  await r.get();
  assert.equal(calls, 1);
});

test('a 405 forces a fresh fetch, at most once per minute', async () => {
  let t = 0;
  let calls = 0;
  const r = createVersionResolver({ ...quiet, now: () => t, sources: [{ name: 'web', fetch: async () => { calls++; return { version: LIVE, isLatest: true }; } }] });
  await r.get();
  r.markRejected(); // right after a fetch: throttled
  await r.get();
  assert.equal(calls, 1);
  t += REFRESH_MIN_GAP_MS + 1;
  r.markRejected();
  await r.get();
  assert.equal(calls, 2);
});

test('WA_WEB_VERSION overrides every source', async () => {
  let calls = 0;
  const r = createVersionResolver({ ...quiet, override: '2.3000.1060000000', sources: [{ name: 'web', fetch: async () => { calls++; return { version: LIVE, isLatest: true }; } }] });
  assert.deepEqual(await r.get(), [2, 3000, 1060000000]);
  assert.equal(calls, 0);
});

test('parseVersion accepts dotted or comma form only', () => {
  assert.deepEqual(parseVersion('2.3000.1057588976'), LIVE);
  assert.deepEqual(parseVersion('2,3000,1057588976'), LIVE);
  assert.equal(parseVersion('latest'), null);
  assert.equal(parseVersion(''), null);
});
