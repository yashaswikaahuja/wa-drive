import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { START_RETRY_MAX_MS, createStartRetrier, startRetryDelayMs } from './start-retry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const session = readFileSync(join(here, 'session.ts'), 'utf8');
const app = readFileSync(join(here, 'createApp.ts'), 'utf8');

/** Manual timers and controllable start attempts. */
function harness() {
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const attempts: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
  let shuttingDown = false;
  const retrier = createStartRetrier({
    start: () => new Promise<void>((resolve, reject) => { attempts.push({ resolve, reject }); }),
    isShuttingDown: () => shuttingDown,
    log: () => {},
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t as any; },
    clearTimer: (t: any) => { t.cleared = true; },
  });
  const live = () => timers.filter((t) => !t.cleared);
  const fire = () => { const t = live().at(-1)!; t.cleared = true; t.fn(); };
  const settle = () => new Promise((r) => setImmediate(r));
  return { retrier, attempts, live, fire, settle, shutdown: () => { shuttingDown = true; } };
}

test('failed starts wait 10 s, 20 s, 40 s ... and never more than 5 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(startRetryDelayMs), [10_000, 20_000, 40_000, 80_000, 160_000]);
  assert.equal(startRetryDelayMs(6), START_RETRY_MAX_MS);
  assert.equal(startRetryDelayMs(500), START_RETRY_MAX_MS);
  assert.equal(startRetryDelayMs(0), 10_000);
});

test('a failed start is retried with growing waits until it works', async () => {
  const h = harness();
  h.retrier.startRetrying('ws-1');
  h.attempts[0].reject(new Error('db down')); await h.settle();
  assert.deepEqual(h.live().map((t) => t.ms), [10_000]);
  h.fire(); h.attempts[1].reject(new Error('db down')); await h.settle();
  assert.deepEqual(h.live().map((t) => t.ms), [20_000]);
  h.fire(); h.attempts[2].resolve(); await h.settle();
  assert.equal(h.live().length, 0);
  assert.deepEqual(h.retrier.pendingIds(), []);
});

test('a stop while an attempt is running ends the retries (Codex on #534)', async () => {
  const h = harness();
  h.retrier.startRetrying('ws-2');
  h.attempts[0].reject(new Error('db down')); await h.settle();
  h.fire(); // retry attempt 2 is now running
  h.retrier.cancel('ws-2'); // the cafe stops WhatsApp
  h.attempts[1].reject(new Error('db down')); await h.settle();
  assert.equal(h.live().length, 0, 'no new retry after the stop');
  assert.equal(h.attempts.length, 2);
});

test('a stop during the first attempt, and shutdown, schedule nothing', async () => {
  const h = harness();
  h.retrier.startRetrying('ws-3');
  h.retrier.cancel('ws-3');
  h.attempts[0].reject(new Error('x')); await h.settle();
  assert.equal(h.live().length, 0);
  h.retrier.startRetrying('ws-3'); // a later start works again
  h.shutdown();
  h.attempts[1].reject(new Error('x')); await h.settle();
  assert.equal(h.live().length, 0);
});

test('the worker uses the retrier for reconnects, boot resume, stop and shutdown', () => {
  assert.match(session, /retrier\.startRetrying\(workspaceId, 'Reconnect failed'\)/);
  assert.doesNotMatch(session, /Reconnect failed:`, e\.message\)/, 'the old log-and-give-up catch is gone');
  assert.match(app, /createHeartbeat\(\{ config, sessions, parent, startSession: startSessionRetrying \}\)/);
  const stop = session.slice(session.indexOf('async function stopSession'), session.indexOf('function closeAllSockets'));
  assert.match(stop, /cancelStartRetry\(workspaceId\)/);
  const close = session.slice(session.indexOf('function closeAllSockets'));
  assert.match(close, /cancelStartRetry\(id\)/);
});
