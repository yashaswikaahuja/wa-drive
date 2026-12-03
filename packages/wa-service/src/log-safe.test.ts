import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskJid, maskPhone } from './log-safe.ts';

test('maskPhone keeps only the last 4 digits', () => {
  assert.equal(maskPhone('917209372901'), '***2901');
  assert.equal(maskPhone('917209372901@s.whatsapp.net'), '***2901');
  assert.equal(maskPhone('12'), '***');
  assert.equal(maskPhone(null), '***');
});

test('maskJid keeps the JID kind', () => {
  assert.equal(maskJid('1234567890123@lid'), '***0123@lid');
  assert.equal(maskJid('917209372901@s.whatsapp.net'), '***2901@s.whatsapp.net');
  assert.equal(maskJid('12345@g.us'), '***2345@g.us');
  assert.equal(maskJid(''), '-');
});

test('session logs no raw phone, LID, name or file name', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'session.ts'), 'utf8');
  // Every console.* call, including multi-line ones, up to its closing `);`.
  const calls = src.match(/console\.(log|warn|error|info)\([\s\S]*?\);/g) || [];
  assert.ok(calls.length > 10, `found only ${calls.length} console calls`);
  const raw = /\$\{\s*(phone|session\.phone|lidNum|senderJid|rawJid|msg\.key\.remoteJid|msg\.key\.participant|pushName|fileName|contactListName|local\?\.name|data\.savedName)\s*[}|]/;
  const leaks = calls.filter((c) => raw.test(c));
  assert.deepEqual(leaks, []);
});
