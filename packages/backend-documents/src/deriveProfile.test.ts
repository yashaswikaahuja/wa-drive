import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOperatorConfirmed } from './deriveProfile.js';

test('operator-confirmed sources win over document extractions', () => {
  for (const s of ['manual', 'document_corrected', 'shared', 'address_engine']) assert.equal(isOperatorConfirmed(s), true, s);
});

test('document and pipeline values do not', () => {
  for (const s of ['document', 'ai', 'whatsapp', 'derived', undefined, null, 1]) assert.equal(isOperatorConfirmed(s), false, String(s));
});
