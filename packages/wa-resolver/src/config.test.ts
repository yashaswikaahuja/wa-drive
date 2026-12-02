import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './config.ts';

test('outside production the dev default keeps local runs working', () => {
  assert.equal(loadConfig({}).SECRET, 'wa-service-secret-2024');
  assert.equal(loadConfig({ WA_SECRET: 'local' }).SECRET, 'local');
});

test('SERVICE_SECRET wins over WA_SECRET', () => {
  assert.equal(loadConfig({ NODE_ENV: 'production', SERVICE_SECRET: 'a1b2c3', WA_SECRET: 'd4e5f6' }).SECRET, 'a1b2c3');
  assert.equal(loadConfig({ NODE_ENV: 'production', WA_SECRET: 'd4e5f6' }).SECRET, 'd4e5f6');
});

test('production refuses a missing or published secret', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /is not set/);
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', WA_SECRET: 'wa-service-secret-2024' }),
    (e: Error) => /published in the repo/.test(e.message) && !e.message.includes('wa-service-secret-2024'),
  );
});
