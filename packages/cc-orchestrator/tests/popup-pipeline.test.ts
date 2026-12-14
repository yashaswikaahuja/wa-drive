/**
 * popup-pipeline.test.ts: the popup Fill runs the server pipeline (#466 D5) and falls back to the
 * in-page fill when the pipeline cannot run. Plain Node, no framework, no browser.
 */
import { fileURLToPath } from 'url';
import path from 'path';
import { loadIifeSource } from '../../../tooling/load-iife-source.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0, failed = 0;
function assert(desc: string, actual: any, expected: any) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { console.log('  ok', desc); passed++; }
  else { console.error('  FAIL', desc); console.error('    expected:', JSON.stringify(expected)); console.error('    actual:  ', JSON.stringify(actual)); failed++; }
}

const g: any = globalThis;
const calls: any[] = [];
let stored: any = {};
let pipelineResponse: any = null;
let scriptsInjected = 0;
g.chrome = {
  storage: { local: { get: async () => stored }, session: { remove: async () => {} } },
  runtime: { sendMessage: (msg: any, cb: any) => { calls.push({ msg: msg.type }); cb({ ok: true, id: 'sess-1' }); }, lastError: null },
  scripting: { executeScript: async () => { scriptsInjected++; throw new Error('in-page fill reached'); } },
};
g.fetch = async (url: string, init: any) => {
  calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null });
  if (url.endsWith('/browser-task/pipeline/run')) return pipelineResponse();
  return { ok: true, status: 200, json: async () => ({}) };
};

const { CcSequentialKernelFill } = await loadIifeSource(path.join(__dirname, '../src/sequential-kernel-fill.ts')) as any;
const ctx = { tabId: 7, profile: { id: 'p-1', data: {} }, backendUrl: 'https://api.example/api', accessToken: 't', runtimeVersion: '5.93.23' };

console.log('\nPopup Fill uses the server pipeline');
pipelineResponse = () => ({
  ok: true, status: 200,
  json: async () => ({
    ok: true, url: 'https://hc.example/Register', formKey: 'hc::x', model: 'm',
    context: { boxesOnPage: 14, assessed: 13, batches: 1, aiCalls: 1, retried: 0, notAssessed: 0, longOptionLists: 0 },
    filled: 2, failed: 0, asked: 1,
    fields: [
      { label: 'Full Name', selector: '#firstname', result: 'filled', profileKey: 'name', relation: 'whole', value: 'T***', source: 'ai' },
      { label: 'Gender', selector: '#gender', result: 'filled', profileKey: 'gender', relation: 'whole', value: 'M***', source: 'ai' },
      { label: 'Category', selector: '#category_id', result: 'asked', profileKey: null, reason: 'Category not in profile', source: 'ai' },
      { label: 'Enter the Captcha', selector: '#captch_wd', result: 'skipped', reason: 'CAPTCHA: the operator types it', source: 'rules' },
    ],
    questions: [{ label: 'Category', selector: '#category_id', why: 'Category not in profile' }],
    notes: [],
  }),
});
let out = await CcSequentialKernelFill.run(ctx);
const call = calls.find((c) => c.url && c.url.endsWith('/browser-task/pipeline/run'));
assert('calls the pipeline route', !!call, true);
assert('sends profile id and tab', call && call.body, { profileId: 'p-1', tabId: 7 });
assert('path is pipeline', out.path, 'pipeline');
assert('filled count', out.filled, 2);
assert('asked box is a skipped record for the operator', out.records[2].result, 'skipped');
assert('asked box needs review', out.records[2].needsReview, true);
assert('source recorded', out.records[0].matchBy, 'pipeline-ai');
assert('masked value only', out.records[0].plannedValue, 'T***');
assert('session saved', out.sessionId, 'sess-1');
assert('message tells the operator', /Filled 2, 1 need you/.test(out.operatorMessage), true);
assert('no in-page injection', scriptsInjected, 0);

console.log('\nFalls back when the pipeline cannot run');
pipelineResponse = () => ({ ok: false, status: 503, json: async () => ({}) });
out = await CcSequentialKernelFill.run(ctx).catch((e: any) => ({ thrown: String(e && e.message) }));
assert('server error falls back to the in-page fill', scriptsInjected > 0, true);

// A proxy timeout or a lost answer means the server may still be filling: no second fill (#466 S39).
for (const status of [502, 504]) {
  scriptsInjected = 0;
  pipelineResponse = () => ({ ok: false, status, json: async () => ({}) });
  out = await CcSequentialKernelFill.run(ctx);
  assert(status + ' does not start the in-page fill', scriptsInjected, 0);
  assert(status + ' tells the operator', /may still be filling/.test(out.operatorMessage), true);
  assert(status + ' is not a success', out.ok, false);
}
scriptsInjected = 0;
pipelineResponse = () => { throw new Error('network lost'); };
out = await CcSequentialKernelFill.run(ctx);
assert('a lost answer does not start the in-page fill', scriptsInjected, 0);
assert('a lost answer says why', out.error, 'pipeline_no_answer');
scriptsInjected = 0;
pipelineResponse = () => ({ ok: false, status: 404, json: async () => ({}) });
await CcSequentialKernelFill.run(ctx).catch(() => null);
assert('an old server without the route falls back', scriptsInjected > 0, true);

scriptsInjected = 0;
stored = { ccFillEngine: 'legacy' };
pipelineResponse = () => { throw new Error('must not be called'); };
await CcSequentialKernelFill.run(ctx).catch(() => null);
assert('ccFillEngine=legacy skips the pipeline', scriptsInjected > 0, true);

scriptsInjected = 0;
stored = {};
await CcSequentialKernelFill.run({ ...ctx, postFillSession: async () => ({}) }).catch(() => null);
assert('service worker path keeps the in-page fill', scriptsInjected > 0, true);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
