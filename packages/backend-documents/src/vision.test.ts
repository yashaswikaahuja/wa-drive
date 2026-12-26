import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { callVision, rateLimitWaitMs, VisionUnavailableError, DEFAULT_GROQ_VISION_MODEL } from './vision.js';
import { tagForSuggested } from './extraction.js';

const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
const limited = (retryAfter?: string) => new Response('{}', { status: 429, headers: retryAfter ? { 'retry-after': retryAfter } : {} });
const gone = () => new Response(JSON.stringify({ error: { message: 'model does not exist' } }), { status: 404 });

beforeEach(() => {
  process.env['MISTRAL_API_KEY'] = 'm';
  process.env['GROQ_API_KEY'] = 'g';
  delete process.env['GROQ_VISION_MODEL'];
  delete process.env['MISTRAL_VISION_MODEL'];
});

function fakeFetch(answers: Array<(url: string, body: any) => Response>) {
  const calls: Array<{ url: string; model: string }> = [];
  const f = (async (url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), model: body.model });
    const next = answers.shift();
    if (!next) throw new Error('unexpected call');
    return next(String(url), body);
  }) as typeof fetch;
  return { f, calls };
}

test('rate-limit wait uses Retry-After, at least 2 s per attempt, at most 20 s', () => {
  assert.equal(rateLimitWaitMs(0, null), 2000);
  assert.equal(rateLimitWaitMs(1, null), 4000);
  assert.equal(rateLimitWaitMs(0, '7'), 7000);
  assert.equal(rateLimitWaitMs(0, '600'), 20000);
  assert.equal(rateLimitWaitMs(2, 'soon'), 6000);
});

test('Mistral answer is returned, asked at temperature 0', async () => {
  let temperature: unknown;
  const { f } = fakeFetch([(_u, body) => { temperature = body.temperature; return ok('```json\n{"document_type":"pan"}\n```'); }]);
  assert.equal(await callVision('x', 'p', 10, { fetch: f, sleep: async () => {} }), '{"document_type":"pan"}');
  assert.equal(temperature, 0);
});

test('a rate-limited Mistral key goes straight to Groq with the current vision model', async () => {
  const waits: number[] = [];
  const { f, calls } = fakeFetch([() => limited('3'), () => limited(), () => limited(), () => ok('{"document_type":"aadhaar"}')]);
  const text = await callVision('x', 'p', 10, { fetch: f, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(text, '{"document_type":"aadhaar"}');
  assert.deepEqual(waits, [3000, 4000]);
  assert.equal(calls.filter((c) => c.url.includes('mistral')).length, 3, 'other Mistral models share the limit');
  assert.equal(calls.at(-1)!.model, DEFAULT_GROQ_VISION_MODEL);
});

test('no provider answering throws instead of returning empty text', async () => {
  const { f } = fakeFetch([() => gone(), () => gone(), () => gone(), () => gone()]);
  await assert.rejects(callVision('x', 'p', 10, { fetch: f, sleep: async () => {} }), VisionUnavailableError);
});

test('tags: seed label, learned title, sure Other, Needs type', () => {
  assert.equal(tagForSuggested({ document_type: { value: 'pan' } }), 'PAN');
  assert.equal(tagForSuggested({ document_type: { value: 'pay_slip' }, document_label: { value: 'Salary Slip' } }), 'Salary Slip');
  assert.equal(tagForSuggested({ document_type: { value: 'electricity_bill' } }), 'Electricity Bill');
  assert.equal(tagForSuggested({ needs_type: true, document_type: { value: 'other', confidence: 0.95 } }), 'Other');
  assert.equal(tagForSuggested({ needs_type: true, document_type: { value: 'other', confidence: 0.3 } }), 'Needs type');
  assert.equal(tagForSuggested({ needs_type: true, document_type: { value: 'marksheet_10th', confidence: 0.9 } }), 'Needs type');
  assert.equal(tagForSuggested({}), null);
});
