import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { START_RETRY_MAX_MS, startRetryDelayMs } from './start-retry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const session = readFileSync(join(here, 'session.ts'), 'utf8');
const app = readFileSync(join(here, 'createApp.ts'), 'utf8');

test('failed starts wait 10 s, 20 s, 40 s ... and never more than 5 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(startRetryDelayMs), [10_000, 20_000, 40_000, 80_000, 160_000]);
  assert.equal(startRetryDelayMs(6), START_RETRY_MAX_MS);
  assert.equal(startRetryDelayMs(500), START_RETRY_MAX_MS);
  assert.equal(startRetryDelayMs(0), 10_000);
});

test('a reconnect that fails is tried again instead of only logged', () => {
  assert.match(session, /startSession\(workspaceId\)\.catch\(\(e\) => retryStartLater\(workspaceId, 'Reconnect failed', e\)\)/);
  assert.doesNotMatch(session, /Reconnect failed:`, e\.message\)/, 'the old log-and-give-up catch is gone');
  // The retry itself keeps retrying on failure and forgets the count on success.
  assert.match(session, /\.catch\(\(err: any\) => retryStartLater\(workspaceId, label, err\)\)/);
  assert.match(session, /\.then\(\(\) => startRetries\.delete\(workspaceId\)\)/);
});

test('boot resume uses the retrying start', () => {
  assert.match(app, /createHeartbeat\(\{ config, sessions, parent, startSession: startSessionRetrying \}\)/);
});

test('an intentional stop or shutdown cancels a pending retry', () => {
  const stop = session.slice(session.indexOf('async function stopSession'), session.indexOf('function closeAllSockets'));
  assert.match(stop, /cancelStartRetry\(workspaceId\)/);
  const close = session.slice(session.indexOf('function closeAllSockets'));
  assert.match(close, /cancelStartRetry\(id\)/);
  assert.match(session, /function retryStartLater[\s\S]{0,80}if \(shuttingDown\) return;/);
});
