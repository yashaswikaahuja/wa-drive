/**
 * Pipeline planning rules from the Kerala HC live run (#466 S28 S29 S33 S34 S36 F64).
 * Bundled with esbuild because the sources import siblings with .js specifiers.
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'cc-pipeline-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export * from ${JSON.stringify(join(here, 'run.ts').replace(/\\/g, '/'))};\nexport * from ${JSON.stringify(join(here, 'planner.ts').replace(/\\/g, '/'))};\n`);
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const mod: any = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });
const { runPipeline, parsePlan, buildPlanPrompt } = mod;

// ── parsePlan: constants are default-deny (S28) ──
const fields = [
  { i: 0, selector: '#citizen_ship', label: 'Citizenship', type: 'dropdown', heading: '', options: ['Indian', 'Other'], maxLength: null, placeholder: '', disabled: false, frameId: 0, humanGate: null, fieldKey: 'k0' },
  { i: 1, selector: '#apptype', label: 'Applicant Type', type: 'dropdown', heading: '', options: ['INDIVIDUAL', 'COMPANY'], maxLength: null, placeholder: '', disabled: false, frameId: 0, humanGate: null, fieldKey: 'k1' },
];
const keys = new Set(['gender', 'name']);
let plan = parsePlan(JSON.stringify({ steps: [
  { i: 0, action: 'fill', concept: 'citizenship', profileKey: null, relation: { kind: 'constant', value: 'Indian' } },
  { i: 1, action: 'fill', concept: 'applicant_type', profileKey: null, relation: { kind: 'constant', value: 'INDIVIDUAL' } },
] }), fields, keys);
assert.equal(plan.get('k0').action, 'ask', 'Citizenship constant becomes ask');
assert.equal(plan.get('k0').askKind, 'no_profile_concept');
assert.equal(plan.get('k1').action, 'fill', 'applicant type constant allowed');
plan = parsePlan(JSON.stringify({ steps: [{ i: 1, action: 'fill', profileKey: null, relation: { kind: 'constant', value: 'INDIVIDUAL' } }] }), fields, keys);
assert.equal(plan.get('k1').action, 'ask', 'constant without a concept is denied');

// ── prompt tells the AI about dropdown identity, native dates and hints (S29 S36 F64 S33) ──
const prompt = buildPlanPrompt({ title: 't', host: 'h' }, fields, { gender: 'one word' }, undefined, { k0: { profileKey: 'gender', relation: { kind: 'identity' }, concept: 'gender' } });
assert.match(prompt.system, /dropdown or radio about the customer/);
assert.match(prompt.system, /YYYY-MM-DD/);
assert.equal(JSON.parse(prompt.user).boxes[0].previous.profileKey, 'gender');

// ── runPipeline on a Kerala-like page ──
function page() {
  return [
    { fieldId: 'a', selector: '#firstname', label: 'Full Name', type: 'text', heading: 'H' },
    { fieldId: 'b', selector: '#date_of_birth', label: 'Date Of Birth', type: 'date', heading: 'H' },
    { fieldId: 'c', selector: '#gender', label: 'Gender', type: 'dropdown', heading: 'H', options: ['Select', 'Female', 'Male', 'Transgender'] },
    { fieldId: 'd', selector: '#confirmuser_id', label: 'Confirm User ID', type: 'text', heading: 'H' },
  ];
}
function deps(saved: any, aiSteps: any[]) {
  const sentFills: any[] = [];
  const prompts: any[] = [];
  let stored: any = null;
  return {
    sentFills, prompts, get stored() { return stored; },
    task: async (body: any) => {
      if (body.task === 'read_form') return { status: 200, payload: { result: { ok: true, url: 'https://hc.example/Register', title: 'Register', fields: page() } } };
      if (body.task === 'fill_form') {
        sentFills.push(...body.fields);
        return { status: 200, payload: { result: { records: body.fields.map((f: any) => ({ selector: f.selector, result: 'filled' })) } } };
      }
      return { status: 200, payload: { result: {} } };
    },
    profile: async () => ({ fields: { name: 'Test Cafe', dob: '15/08/1990', gender: 'M' } }),
    ai: async (req: any) => { prompts.push(req); return { ok: true, content: JSON.stringify({ steps: aiSteps }), model: 'm' }; },
    vision: false,
    loadPlan: async () => saved,
    savePlan: async (_k: string, steps: any) => { stored = steps; },
  };
}
const aiSteps = [
  { i: 0, action: 'fill', concept: 'name', profileKey: 'name', relation: { kind: 'identity' } },
  { i: 1, action: 'fill', concept: 'dob', profileKey: 'dob', relation: { kind: 'date', format: 'DD/MM/YYYY' } },
  { i: 2, action: 'fill', concept: 'gender', profileKey: 'gender', relation: { kind: 'identity' } },
  { i: 3, action: 'skip', concept: 'user_id_confirm', reason: 'duplicate' },
];
const d1: any = deps({}, aiSteps);
const r1: any = await runPipeline(d1, { tabId: 1 });
assert.equal(r1.ok, true);
const byLabel = Object.fromEntries(d1.sentFills.map((f: any) => [f.label, f.value]));
assert.equal(byLabel['Date Of Birth'], '1990-08-15', 'native date filled as YYYY-MM-DD (F64)');
assert.equal(byLabel['Gender'], 'Male', 'profile gender M picks the Male option (S36)');
// Stored steps are unconfirmed proposals and no skip is stored (S33 S34).
const storedSteps: any[] = Object.values(d1.stored);
assert.ok(storedSteps.length >= 3);
assert.ok(storedSteps.every((s) => s.confirmed === false && s.source === 'ai'));
assert.ok(storedSteps.every((s) => s.action !== 'skip'));

// Next run: an unconfirmed saved step is a hint, the AI still sees the box (S33).
const d2: any = deps(d1.stored, aiSteps);
await runPipeline(d2, { tabId: 1 });
const boxes = JSON.parse(d2.prompts[0].user).boxes;
assert.ok(boxes.some((b: any) => b.label === 'Gender' && b.previous && b.previous.profileKey === 'gender'), 'saved step sent as previous');
// A confirmed step is reused without the AI.
const confirmed = { ...d1.stored };
for (const k of Object.keys(confirmed)) confirmed[k] = { ...confirmed[k], confirmed: true };
const d3: any = deps(confirmed, aiSteps);
await runPipeline(d3, { tabId: 1 });
const boxes3 = d3.prompts.length ? JSON.parse(d3.prompts[0].user).boxes : [];
assert.ok(!boxes3.some((b: any) => b.label === 'Gender'), 'confirmed Gender not re-asked');

console.log('pipeline.test.ts passed');
