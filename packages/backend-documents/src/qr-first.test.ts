// Aadhaar QR first: with a usable QR the AI is not asked for the address.
// The vision API is replaced by a fetch stub, so no network call and no key is used.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { aiFieldsFor, extractFieldsForType, QR_ADDRESS_KEYS } from './extraction.js';

// Synthetic legacy (unsigned XML) QR: no real person, and no signing key needed.
const XML = '<PrintLetterBarcodeData uid="999999999999" name="Test Person" loc="Ward 4" vtc="Belauri" po="Belauri" dist="Purnia" state="Bihar" pc="854302"/>';

let qrPng: (text: string, scale?: number) => Promise<Buffer>;
const prompts: string[] = [];
let reply: () => Response;
const realFetch = globalThis.fetch;
const realKey = process.env.MISTRAL_API_KEY;

before(async () => {
  // Test helper shipped in backend-address's dist (not part of its public exports).
  const main = createRequire(import.meta.url).resolve('@cybercontrol/backend-address');
  ({ qrPng } = await import(pathToFileURL(join(dirname(main), 'qr-fixture-image.js')).href) as any);
  process.env.MISTRAL_API_KEY = 'test-key';
  globalThis.fetch = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'));
    prompts.push(body.messages?.[0]?.content?.[0]?.text ?? '');
    return reply();
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.MISTRAL_API_KEY;
  else process.env.MISTRAL_API_KEY = realKey;
});

const ok = (fields: Record<string, string>) => () =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(fields) } }] }), { status: 200 });
const askedKeys = (prompt: string) => (prompt.match(/with these keys: ([^.]*)\./)?.[1] ?? '').split(', ');

test('aiFieldsFor drops the QR address keys only when the QR is usable', () => {
  const fields = ['name', 'dob', 'address', 'village', 'pincode', 'city', 'aadhaar_number'];
  assert.deepEqual(aiFieldsFor(fields, true), ['name', 'dob', 'city', 'aadhaar_number']);
  assert.deepEqual(aiFieldsFor(fields, false), fields);
  assert.ok(QR_ADDRESS_KEYS.has('police_station'));
});

test('usable QR: the AI is asked only for the non-address fields and cannot overwrite the address', async () => {
  prompts.length = 0;
  reply = ok({ name: 'Test Person', village: 'Wrong Village', aadhaar_number: '' });
  const image = await qrPng(XML);
  const { suggested } = await extractFieldsForType(image, 'f-qr', 'aadhaar', ['name', 'dob', 'address', 'village', 'pincode', 'aadhaar_number']);
  assert.equal(prompts.length, 1);
  const keys = askedKeys(prompts[0]);
  assert.ok(keys.includes('name') && keys.includes('aadhaar_number'));
  for (const k of ['address', 'village', 'pincode']) assert.ok(!keys.includes(k), `AI not asked for ${k}`);
  assert.equal(suggested.name?.value, 'Test Person');
  assert.notEqual(suggested.village?.value, 'Wrong Village', 'AI address values are dropped');
  // No database in this test: the QR address is still written, unconfirmed.
  assert.equal(suggested.village?.value, 'Belauri');
  assert.equal(suggested.village?.addressSource, 'aadhaar_qr');
  assert.equal(suggested.village?.needsReview, true, 'not confirmed by LGD');
  assert.equal(suggested.pincode?.value, '854302');
});

test('no QR: the AI reads every field as before', async () => {
  prompts.length = 0;
  reply = ok({ name: 'Test Person', village: 'Belauri' });
  const blank = await qrPng('https://example.org/not-aadhaar');
  const { suggested } = await extractFieldsForType(blank, 'f-noqr', 'aadhaar', ['name', 'village', 'pincode']);
  assert.deepEqual(askedKeys(prompts[0]).filter((k) => k !== 'name_devanagari'), ['name', 'village', 'pincode']);
  assert.equal(suggested.village?.value, 'Belauri');
});

test('usable QR and a failing AI call: the extraction still returns', async () => {
  reply = () => new Response('down', { status: 500 });
  const { suggested } = await extractFieldsForType(await qrPng(XML), 'f-down', 'aadhaar', ['name', 'village']);
  assert.equal(suggested.document_type?.value, 'aadhaar');
  assert.equal(suggested.name, undefined);
});

test('no QR and a failing AI call: the error is raised as before', async () => {
  reply = () => new Response('down', { status: 500 });
  await assert.rejects(extractFieldsForType(await qrPng('https://example.org/x'), 'f-down2', 'aadhaar', ['name']));
});
