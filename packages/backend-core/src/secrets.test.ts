import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSecret } from './secrets.js';

const prod = (extra: Record<string, string>) => ({ NODE_ENV: 'production', ...extra });

test('outside production the dev default fills a missing secret', () => {
  assert.equal(resolveSecret('JWT_SECRET', 'dev-secret-change-me', {}), 'dev-secret-change-me');
  assert.equal(resolveSecret('JWT_SECRET', 'dev', { NODE_ENV: 'development', JWT_SECRET: 'x' }), 'x');
  assert.equal(resolveSecret('JWT_SECRET', 'dev', { JWT_SECRET: '' }), 'dev');
});

test('production refuses a missing secret', () => {
  assert.throws(() => resolveSecret('JWT_SECRET', 'dev', prod({})), /JWT_SECRET is not set/);
  assert.throws(() => resolveSecret('JWT_SECRET', 'dev', prod({ JWT_SECRET: '   ' })), /not set/);
});

test('production refuses published defaults without printing them', () => {
  for (const v of ['dev-secret-change-me', 'wa-service-secret-2024', 'change-me', ' worker-secret ']) {
    assert.throws(
      () => resolveSecret('WA_SECRET', 'dev', prod({ WA_SECRET: v })),
      (e: Error) => /published in the repo/.test(e.message) && !e.message.includes(v.trim()),
    );
  }
});

test('production accepts a real secret, including short CI values', () => {
  assert.equal(resolveSecret('WA_SECRET', 'dev', prod({ WA_SECRET: 'b7e1c0d4' })), 'b7e1c0d4');
  assert.equal(resolveSecret('JWT_SECRET', 'dev', prod({ JWT_SECRET: 'ci' })), 'ci');
});

test('the first set name wins', () => {
  const env = prod({ SERVICE_SECRET: '', WA_SECRET: 'from-wa' });
  assert.equal(resolveSecret(['SERVICE_SECRET', 'WA_SECRET'], 'dev', env), 'from-wa');
  assert.throws(() => resolveSecret(['SERVICE_SECRET', 'WA_SECRET'], 'dev', prod({})), /SERVICE_SECRET or WA_SECRET is not set/);
});
