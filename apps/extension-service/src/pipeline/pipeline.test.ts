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
writeFileSync(entry, ['run.ts', 'planner.ts', 'relations.ts'].map((f) => `export * from ${JSON.stringify(join(here, f).replace(/\\/g, '/'))};`).join('\n') + '\n');
const out = join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const mod: any = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });
const { runPipeline, parsePlan, buildPlanPrompt, planWithAi, applyRelation, normalizeRelation } = mod;

// ── Email split over a user-name box and a domain dropdown (IBPS, #466 F45) ──
assert.deepEqual(normalizeRelation({ kind: 'email_part', part: 'local' }), { kind: 'email_part', part: 'local' });
assert.equal(normalizeRelation({ kind: 'email_part', part: 'x' }), null);
assert.equal(applyRelation('test.cafe@Example.com', { kind: 'email_part', part: 'local' }), 'test.cafe');
assert.equal(applyRelation('test.cafe@Example.com', { kind: 'email_part', part: 'domain' }), 'example.com');
assert.equal(applyRelation('no-at-sign', { kind: 'email_part', part: 'local' }), null);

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
const prompt = buildPlanPrompt({ page: { title: 't', host: 'h' }, form: fields, assess: fields, profileShapes: { gender: 'one word' }, hints: { k0: { profileKey: 'gender', relation: { kind: 'identity' }, concept: 'gender' } } });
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

// A fill task that returns no records says why, instead of "did not land" (#466 S38).
{
  // The run uses the form's existing Mappings entry and records into it (S38).
  const existing = {
    s_old123: {
      _meta: { hostname: 'hc.example' },
      full_name_row: { label: 'Full Name', profileKey: 'name', relation: { kind: 'identity' }, source: 'manual' },
      gender_row: { label: 'Gender', profileKey: 'gender', relation: { kind: 'identity' }, source: 'agent' },
      dob_row: { label: 'Date Of Birth', profileKey: 'dob', source: 'agent' },
    },
    other_host: { _meta: { hostname: 'elsewhere.example' }, a: { label: 'Full Name', profileKey: 'x', source: 'manual' } },
  };
  const dLink: any = deps({}, aiSteps);
  const recorded: any[] = [];
  dLink.loadMappings = async () => existing;
  dLink.recordMappings = async (formKey: string, updates: any, meta: any) => { recorded.push({ formKey, updates, meta }); };
  const rLink: any = await runPipeline(dLink, { tabId: 1 });
  const asked = JSON.parse(dLink.prompts[0].user).boxes;
  assert.ok(!asked.some((b: any) => b.label === 'Full Name'), 'an owner row is applied without the AI');
  assert.equal(rLink.fields.find((f: any) => f.label === 'Full Name').result, 'filled');
  assert.equal(asked.find((b: any) => b.label === 'Gender').previous.profileKey, 'gender', 'an agent row is a hint');
  assert.equal(recorded[0].formKey, 's_old123', 'recorded into the existing entry, not a new one');
  assert.ok(recorded[0].updates.full_name_row && recorded[0].updates.gender_row, 'recorded onto the existing rows');
  assert.equal(recorded[0].meta.recordedBy, undefined);
}
{
  // Every box is recorded for the Mappings panel, with its planned key (S38).
  const dRec: any = deps({}, aiSteps);
  const recorded: any[] = [];
  dRec.recordMappings = async (formKey: string, updates: any, meta: any) => { recorded.push({ formKey, updates, meta }); };
  await runPipeline(dRec, { tabId: 1 });
  assert.equal(recorded.length, 1);
  const rows: any[] = Object.values(recorded[0].updates);
  assert.equal(rows.length, 4, 'every box is recorded');
  assert.equal(rows.find((r) => r.label === 'Gender').profileKey, 'gender');
  assert.equal(rows.find((r) => r.label === 'Confirm User ID').profileKey, null, 'a skipped box is recorded without a key');
  assert.equal(recorded[0].meta.hostname, 'hc.example');
}
{
  const dErr: any = deps({}, aiSteps);
  dErr.task = async (body: any) => {
    if (body.task === 'read_form') return { status: 200, payload: { result: { ok: true, url: 'https://hc.example/Register', title: 'Register', fields: page() } } };
    if (body.task === 'fill_form') return { status: 200, payload: { result: { ok: false, error: 'fill_threw: boom', records: [] } } };
    return { status: 200, payload: { result: {} } };
  };
  dErr.ai = async () => ({ ok: true, content: JSON.stringify({ steps: aiSteps }), model: 'm' });
  const rErr: any = await runPipeline(dErr, { tabId: 1 });
  const nameRow = rErr.fields.find((f: any) => f.label === 'Full Name');
  assert.equal(nameRow.result, 'failed');
  assert.equal(nameRow.reason, 'fill_threw: boom', 'the extension error is the reason');
  const dNone: any = deps({}, aiSteps);
  dNone.task = async (body: any) => {
    if (body.task === 'read_form') return { status: 200, payload: { result: { ok: true, url: 'https://hc.example/Register', title: 'Register', fields: page() } } };
    if (body.task === 'fill_form') return { status: 200, payload: { result: { ok: true, records: [] } } };
    return { status: 200, payload: { result: {} } };
  };
  const rNone: any = await runPipeline(dNone, { tabId: 1 });
  assert.equal(rNone.fields.find((f: any) => f.label === 'Full Name').reason, 'no_record', 'a box the extension never reported is no_record');
}

// ── Complete context (#466 S3-S6) ──
{
  const mk = (i: number, extra: any = {}) => ({ i, selector: '#f' + i, label: 'Box ' + i, type: 'text', heading: i < 50 ? 'Personal Details' : 'Address', options: null, maxLength: null, placeholder: '', disabled: false, frameId: 0, humanGate: null, fieldKey: 'f' + i, ...extra });
  const form = [
    mk(0, { label: 'Name', heading: "Father's Details", idAttr: 'txtFatherName', alsoCalled: ['पिता का नाम'], required: true }),
    mk(1, { label: 'Security Code', humanGate: 'captcha' }),
    mk(2, { label: 'State', type: 'dropdown', options: Array.from({ length: 37 }, (_, k) => 'State ' + k) }),
    mk(3, { label: 'District', type: 'dropdown', options: Array.from({ length: 75 }, (_, k) => 'District ' + k) }),
  ];
  const p = buildPlanPrompt({ page: { title: 'Form', host: 'h', path: '/apply', navigation: ['Basic Information', 'Save & Next'] }, form, assess: [form[0], form[2], form[3]], decided: { f1: 'skip: CAPTCHA' }, profileShapes: { father_name: '2 words' } });
  const u = JSON.parse(p.user);
  assert.equal(u.form.length, 4, 'every box on the page is sent as context');
  assert.equal(u.form[1].decided, 'skip: CAPTCHA', 'decided boxes say what was decided');
  assert.equal(u.boxes.length, 3);
  assert.equal(u.boxes[0].id, 'txtFatherName', 'control id is evidence');
  assert.deepEqual(u.boxes[0].alsoCalled, ['पिता का नाम'], 'other labels are evidence');
  assert.equal(u.boxes[0].required, true);
  assert.equal(u.boxes[0].section, "Father's Details");
  assert.equal(u.boxes[1].options.length, 37, 'a 37-option list is sent in full');
  assert.equal(u.boxes[2].options.count, 75, 'a long list is summarised, not cut silently');
  assert.deepEqual(u.page.navigation, ['Basic Information', 'Save & Next']);
  assert.equal(u.page.sections[0].name, "Father's Details");

  // 90 boxes: batches of at most 40, each with the whole form; a box the AI skips is re-asked once, then not_assessed.
  const big = Array.from({ length: 90 }, (_, i) => mk(i));
  const calls: any[] = [];
  const ai = async (req: any) => {
    calls.push(req);
    const u2 = JSON.parse(req.user);
    // Answer every box except #7, never.
    const steps = u2.boxes.filter((b: any) => b.i !== 7).map((b: any) => ({ i: b.i, action: 'ask', concept: 'x', askKind: 'ambiguous', reason: 'r' }));
    return { ok: true, content: JSON.stringify({ steps }), model: 'm' };
  };
  const r = await planWithAi(ai, { page: { title: 't', host: 'h' }, form: big, assess: big, profileShapes: {} }, null);
  assert.equal(r.stats.batches, 3);
  assert.ok(calls.every((c) => JSON.parse(c.user).form.length === 90), 'every batch carries the whole form');
  assert.ok(calls.every((c) => JSON.parse(c.user).boxes.length <= 40));
  assert.ok(calls.every((c) => c.maxTokens >= 1024 && c.maxTokens <= 8000), 'output budget sized per batch');
  assert.equal(r.stats.retried, 1, 'the missing box is asked again');
  assert.equal(r.stats.notAssessed, 1);
  assert.equal(r.steps.get('f7').askKind, 'not_assessed');
  assert.equal(r.steps.size, 90, 'every box has a step');
}

// ── Request size, AI failure reason, time limit (#466 S39) ──
{
  const mk = (i: number, heading: string) => ({ i, selector: '#g' + i, label: 'Box ' + i, type: 'text', heading, options: null, maxLength: null, placeholder: '', disabled: false, frameId: 0, humanGate: null, fieldKey: 'g' + i });
  const heads = ['A', 'B', 'C', 'D', 'E'];
  const form = heads.flatMap((h, s) => [0, 1, 2].map((k) => mk(s * 3 + k, h)));
  // Deciding a box in section C sends sections B, C and D, not A or E; every section stays in page.sections.
  const p = JSON.parse(buildPlanPrompt({ page: { title: 't', host: 'h' }, form, assess: [form[6]], profileShapes: {} }).user);
  assert.deepEqual([...new Set(p.form.map((l: any) => l.section))], ['B', 'C', 'D'], 'only the neighbouring sections travel with a batch');
  assert.equal(p.page.sections.length, 5, 'every section is still listed with its box count');

  // The AI fails (credit limit): the box says so, not "no AI configured".
  const dFail: any = deps({}, []);
  dFail.ai = async () => ({ ok: false, content: null, error: 'AI API error 402 (openrouter): Prompt tokens limit exceeded' });
  const rFail: any = await runPipeline(dFail, { tabId: 1 });
  const geno = rFail.fields.find((f: any) => f.label === 'Gender');
  assert.ok(/AI planner failed/.test(geno.reason) && /402/.test(geno.reason), 'the AI error is the reason: ' + geno.reason);
  assert.ok(!/no AI configured/.test(JSON.stringify(rFail.fields)), 'a failing AI is not reported as a missing one');

  // Past the time limit no further batch is sent; those boxes are asked with that reason.
  const big = Array.from({ length: 90 }, (_, i) => mk(i, 'S'));
  let calls = 0;
  const slow = async (req: any) => {
    calls++;
    const u2 = JSON.parse(req.user);
    return { ok: true, content: JSON.stringify({ steps: u2.boxes.map((b: any) => ({ i: b.i, action: 'ask', concept: 'x', askKind: 'ambiguous', reason: 'r' })) }), model: 'm' };
  };
  const rLate = await planWithAi(slow, { page: { title: 't', host: 'h' }, form: big, assess: big, profileShapes: {}, deadline: Date.now() - 1 }, null);
  assert.equal(calls, 0, 'no request after the deadline');
  assert.equal(rLate.stats.notAssessed, 90);
  assert.ok(/ran out of time/.test(rLate.steps.get('g5').reason));
}
console.log('pipeline.test.ts passed');
