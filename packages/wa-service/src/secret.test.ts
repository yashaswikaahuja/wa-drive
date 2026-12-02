import test from 'node:test';
import assert from 'node:assert/strict';
import { DEV_WORKER_SECRET, resolveWorkerSecret } from './secret.ts';

const ORDER = ['SERVICE_SECRET', 'WA_SECRET'] as const;

test('outside production the dev default fills a missing secret', () => {
  assert.equal(resolveWorkerSecret({}, ORDER), DEV_WORKER_SECRET);
  assert.equal(resolveWorkerSecret({ NODE_ENV: 'development', WA_SECRET: 'x' }, ORDER), 'x');
});

test('SERVICE_SECRET falls back to WA_SECRET (the AWS compose sets only WA_SECRET)', () => {
  const env = { NODE_ENV: 'production', WA_SECRET: '3f9a7c21d4' };
  assert.equal(resolveWorkerSecret(env, ORDER), '3f9a7c21d4');
  assert.equal(resolveWorkerSecret({ ...env, SERVICE_SECRET: 'svc-own-1' }, ORDER), 'svc-own-1');
});

test('production refuses a missing or published secret without printing it', () => {
  assert.throws(() => resolveWorkerSecret({ NODE_ENV: 'production' }, ORDER), /SERVICE_SECRET or WA_SECRET is not set/);
  assert.throws(
    () => resolveWorkerSecret({ NODE_ENV: 'production', WA_SECRET: 'wa-service-secret-2024' }, ORDER),
    (e: Error) => /published in the repo/.test(e.message) && !e.message.includes('wa-service-secret-2024'),
  );
});

test('config no longer hard-codes the published secret as a fallback', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('./config.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\|\|\s*'wa-service-secret-2024'/);
  assert.match(src, /resolveWorkerSecret\(env, \['SERVICE_SECRET', 'WA_SECRET'\]\)/);
});
