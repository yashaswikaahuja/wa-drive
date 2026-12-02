import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backoffMs, createOutbox, isRetryable, type OutboxJob } from './outbox.ts';

const quiet = { log() {}, warn() {}, error() {} };
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const input = (id: string, receivedAt = 1_000) => ({
  id, workspaceId: 'd905b2fa-0000', phone: '917209372901', senderName: 'x', profilePicUrl: null,
  fileName: `917209372901_1733100000000_${id}.jpg`, receivedAt,
});

async function setup(results: Array<'ok' | number | 'net'>, extra: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'outbox-'));
  const seen: Array<{ job: OutboxJob; bytes: string }> = [];
  let clock = 1_000;
  const outbox = createOutbox({
    dir,
    log: quiet,
    now: () => clock,
    upload: async (job, buffer) => {
      seen.push({ job, bytes: buffer.toString() });
      const r = results.shift() ?? 'ok';
      if (r === 'net') throw new Error('ECONNREFUSED');
      if (r !== 'ok') throw httpError(r);
    },
    ...extra,
  });
  return { dir, outbox, seen, tick: (ms: number) => { clock += ms; } };
}

test('retry rules: network, 401, 429 and 5xx wait; 400 and 413 are final', () => {
  assert.equal(isRetryable(new Error('socket hang up')), true);
  for (const s of [401, 408, 429, 500, 502, 503]) assert.equal(isRetryable(httpError(s)), true, String(s));
  for (const s of [400, 404, 413]) assert.equal(isRetryable(httpError(s)), false, String(s));
  assert.deepEqual([1, 2, 3, 7, 20].map(backoffMs), [30_000, 60_000, 120_000, 1_800_000, 1_800_000]);
});

test('a delivered file leaves nothing on disk', async () => {
  const { dir, outbox } = await setup(['ok']);
  assert.equal(await outbox.deliver(input('A1'), Buffer.from('photo')), 'sent');
  assert.deepEqual(await readdir(dir).catch(() => []), []);
});

test('hub down: the file waits, then arrives with the same name and bytes', async () => {
  const { outbox, seen, tick } = await setup(['net', 'ok']);
  assert.equal(await outbox.deliver(input('B1'), Buffer.from('aadhaar-front')), 'queued');
  assert.equal((await outbox.list()).length, 1);
  await outbox.drain(); // not due yet (30 s backoff)
  assert.equal(seen.length, 1);
  tick(30_000);
  await outbox.drain();
  assert.equal(seen.length, 2);
  assert.equal(seen[1].job.fileName, seen[0].job.fileName);
  assert.equal(seen[1].bytes, 'aadhaar-front');
  assert.equal((await outbox.list()).length, 0);
});

test('Drive not linked (401) keeps retrying with growing waits until it is', async () => {
  const { outbox, seen, tick } = await setup([401, 401, 401, 'ok']);
  await outbox.deliver(input('C1'), Buffer.from('pan'));
  tick(30_000); await outbox.drain();
  let [job] = await outbox.list();
  assert.equal(job.attempts, 2);
  assert.equal(job.lastStatus, 401);
  tick(59_000); await outbox.drain();
  assert.equal(seen.length, 2, 'second wait is 60 s');
  tick(1_000); await outbox.drain();
  [job] = await outbox.list();
  assert.equal(job.attempts, 3);
  tick(120_000); await outbox.drain();
  assert.equal(seen.length, 4);
  assert.equal((await outbox.list()).length, 0);
});

test('a final refusal is not queued, and a queued file refused later is dropped', async () => {
  const a = await setup([400]);
  assert.equal(await a.outbox.deliver(input('D1'), Buffer.from('x')), 'dropped');
  assert.equal((await a.outbox.list()).length, 0);
  const b = await setup([503, 400]);
  await b.outbox.deliver(input('D2'), Buffer.from('x'));
  b.tick(30_000); await b.outbox.drain();
  assert.equal((await b.outbox.list()).length, 0);
});

test('queued files survive a restart (a new outbox on the same folder delivers them)', async () => {
  const first = await setup(['net']);
  await first.outbox.deliver(input('E1'), Buffer.from('bank-passbook'));
  const delivered: string[] = [];
  const second = createOutbox({
    dir: first.dir, log: quiet, now: () => 1_000 + 31_000,
    upload: async (job, buffer) => { delivered.push(`${job.fileName}:${buffer}`); },
  });
  await second.drain();
  assert.deepEqual(delivered, ['917209372901_1733100000000_E1.jpg:bank-passbook']);
});

test('old files are given up after maxAge, and the oldest go first when the queue is full', async () => {
  const aged = await setup(['net'], { maxAgeMs: 60_000 });
  await aged.outbox.deliver(input('F1'), Buffer.from('x'));
  aged.tick(61_000); await aged.outbox.drain();
  assert.equal(aged.seen.length, 1, 'not retried');
  assert.equal((await aged.outbox.list()).length, 0);

  const full = await setup(['net', 'net', 'net', 'net'], { maxBytes: 10 });
  await full.outbox.deliver(input('G1', 1), Buffer.from('aaaa'));
  await full.outbox.deliver(input('G2', 2), Buffer.from('bbbb'));
  await full.outbox.deliver(input('G3', 3), Buffer.from('cccc')); // 12 bytes > 10: G1 goes
  assert.deepEqual((await full.outbox.list()).map((j) => j.id), ['G2', 'G3']);
  assert.equal(await full.outbox.deliver(input('G4', 4), Buffer.alloc(11)), 'dropped');
});

test('one unreachable hub stops the pass instead of timing out on every file', async () => {
  const { outbox, seen, tick } = await setup(['net', 'net', 'net']);
  await outbox.deliver(input('H1', 1), Buffer.from('1'));
  await outbox.deliver(input('H2', 2), Buffer.from('2'));
  tick(30_000);
  await outbox.drain();
  assert.equal(seen.length, 3, 'two first attempts + one retry, then the pass stops');
});
