/**
 * Form-filling pipeline (docs/decisions/form-fill-pipeline.md).
 *
 *   look    read_form on the tab
 *   plan    saved plan for this form -> AI for boxes it does not cover -> rules when no AI
 *   value   apply each relation to the stored profile, on the server
 *   guard   skip OTP / CAPTCHA / upload / submit / locked boxes; never type a value longer
 *           than its box; a choice must match one of the box's options
 *   fill    fill_form with the planned boxes
 *   check   every box's read-back from the fill records
 *   repair  boxes that did not land get one more AI plan with the failure reason
 *   ask     everything the pipeline could not fill becomes a question for the operator
 *   save    the steps that worked are saved for this workspace and form
 *
 * It never clicks, never submits, never touches OTP or CAPTCHA. Profile values never reach the
 * AI, and results carry masked values only.
 */
import { applyRelation, maskValue, normalizeRelation, valueShape, type Relation } from './relations.js';
import { isOwnerRow, pickMappingEntry, rowFor } from './mapping-link.js';
import { planWithAi, type AiCall, type PageField, type PlanContextStats, type PlanHint, type PlanStep } from './planner.js';

export type TaskRunner = (body: any) => Promise<{ status: number; payload: any }>;

export type PipelineDeps = {
  task: TaskRunner;
  profile: () => Promise<{ fields: Record<string, string> } | null>;
  ai: AiCall | null;
  vision: boolean;
  loadPlan: (formKey: string) => Promise<Record<string, PlanStep>>;
  savePlan: (formKey: string, steps: Record<string, PlanStep>, clean: boolean) => Promise<void>;
  /** Record every box and its planned profile key in the shared mappings document (Mappings panel), as unconfirmed proposals (#466 S38). */
  recordMappings?: (formKey: string, updates: Record<string, any>, meta: Record<string, any>) => Promise<void>;
  /** The shared form_mappings document: owner-set rows are applied, other rows are AI hints (#466 S38). */
  loadMappings?: () => Promise<Record<string, any>>;
  /** Records one step of this run for the run trace (#466 S39); optional. */
  trace?: (step: string, data?: any) => void;
  /** Time the AI planner may use before the rest of the boxes are asked instead; default 40 s. */
  aiBudgetMs?: number;
};

const SECRET_KEY = /(password|passcode|otp|one.?time|captcha|payment|card.?number|cvv|security.?code|\bpin\b|secret|token)/i;
const NOT_INPUT = new Set(['button', 'link', 'hover', 'drag', 'drop', 'submit']);
const CHOICE = /^(dropdown|select|radio|radio-group|mat-select|ng-dropdown|mat-radio|checkbox-group)$/;

function norm(s: any) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();
}

/** Form identity: page address without query, plus the most common section heading. */
export function formKeyOf(url: string, fields: PageField[]) {
  let base = '';
  try {
    const u = new URL(url);
    base = u.host + u.pathname + (u.hash || '');
  } catch { base = String(url || '').split('?')[0]; }
  const count = new Map<string, number>();
  for (const f of fields) if (f.heading) count.set(norm(f.heading), (count.get(norm(f.heading)) || 0) + 1);
  let top = '';
  let best = 0;
  for (const [h, n] of count) if (n > best) { top = h; best = n; }
  return (base + (top ? '::' + top.slice(0, 80) : '')).slice(0, 300);
}

export function pageFields(raw: any[]): PageField[] {
  const seen = new Map<string, number>();
  const out: PageField[] = [];
  for (const f of Array.isArray(raw) ? raw : []) {
    if (!f || !f.selector || !f.fieldId) continue;
    const type = String(f.type || 'text');
    if (NOT_INPUT.has(type) || f.role) continue;
    const label = String(f.visualLabel || f.label || '').trim();
    const heading = String(f.heading || '').trim();
    const base = `${norm(heading)}|${norm(label)}|${type}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    const maxLength = f.rules && Number(f.rules.maxLength) > 0 ? Number(f.rules.maxLength) : null;
    out.push({
      i: out.length,
      selector: String(f.selector),
      label,
      type,
      heading,
      options: Array.isArray(f.options) ? f.options.map((o: any) => String(typeof o === 'string' ? o : (o && (o.text || o.label || o.value)) || '')) : (f.options === 'dynamic' ? null : null),
      maxLength,
      placeholder: String(f.placeholder || ''),
      disabled: !!f.disabled,
      frameId: Number.isFinite(Number(f.frameId)) ? Number(f.frameId) : null,
      humanGate: f.humanGate || null,
      canonicalKey: f.canonicalKey || null,
      fieldKey: base + '#' + n,
      ...evidenceOf(f, label),
    });
  }
  return out;
}

/**
 * Everything the extractor saw about a box besides its main label, for the AI (#466 S3):
 * other labels (nearby text, aria, placeholder, Hindi label), the control's id and name, the
 * required mark, rules and what the box depends on.
 */
function evidenceOf(f: any, label: string) {
  const locs: any[] = Array.isArray(f.locators) ? f.locators : [];
  const loc = (type: string) => {
    const hit = locs.find((l) => l && l.type === type && l.value);
    return hit ? String(hit.value) : '';
  };
  const idAttr = loc('id').replace(/^#/, '');
  const nameAttr = (loc('name').match(/\[name="([^"]+)"\]/) || [])[1] || '';
  const seen = new Set<string>([norm(label)]);
  const alsoCalled: string[] = [];
  for (const s of [f.label, f.visualLabel, loc('label-en'), loc('label-hi'), loc('nearby'), loc('aria-label'), f.placeholder]) {
    const v = String(s || '').replace(/\s+/g, ' ').trim();
    if (!v || seen.has(norm(v))) continue;
    seen.add(norm(v));
    alsoCalled.push(v.slice(0, 120));
  }
  const rules = f.rules && typeof f.rules === 'object' ? f.rules : null;
  return {
    alsoCalled,
    idAttr: idAttr.slice(0, 80),
    nameAttr: nameAttr.slice(0, 80),
    required: !!(rules && rules.required),
    rules,
    dependsOn: f.dependsOn ? String(f.dependsOn).slice(0, 120) : null,
  };
}

/** Visible buttons and step links: where the form sits in its flow ("Basic Information", "Save & Next"). */
function navigationOf(raw: any[]): string[] {
  const out: string[] = [];
  for (const f of Array.isArray(raw) ? raw : []) {
    if (!f || !f.role) continue;
    const t = String(f.visualLabel || f.label || '').replace(/\s+/g, ' ').trim();
    if (t && t.length >= 2 && !out.includes(t)) out.push(t.slice(0, 60));
    if (out.length >= 20) break;
  }
  return out;
}

/** Boxes the pipeline must never fill, with the reason shown to the operator. */
function hardSkip(f: PageField): string | null {
  if (f.humanGate === 'captcha') return 'CAPTCHA: the operator types it';
  if (f.humanGate === 'otp') return 'OTP: the operator types it';
  if (f.humanGate === 'upload' || f.type === 'file') return 'file upload: use upload_file';
  if (f.humanGate === 'submit') return 'submit control';
  if (f.type === 'search' || f.type === 'password') return 'not part of the application';
  if (f.disabled) return 'locked now; it opens later on the page';
  return null;
}

function rulesStep(f: PageField, profile: Record<string, string>, canonical: string | null, aiError: string | null = null): PlanStep {
  if (canonical && profile[canonical] != null) {
    let relation: Relation = { kind: 'identity' };
    if (canonical === 'dob') {
      const fmt = `${f.placeholder} ${f.label}`.toUpperCase().match(/DD[\/\-.]MM[\/\-.]YYYY|YYYY-MM-DD/);
      if (fmt) relation = { kind: 'date', format: fmt[0] };
    }
    return { fieldKey: f.fieldKey, action: 'fill', profileKey: canonical, relation, reason: 'field type rule', source: 'rules' };
  }
  return { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: aiError ? ('the AI planner failed (' + aiError + ') and no rule fits this box') : 'no AI configured and no rule for this box', source: 'rules' };
}

/** A choice value must be one of the options; returns the option text or null. */
export function matchOption(value: string, options: string[] | null): string | null {
  if (!options) return value;
  const v = norm(value);
  if (!v) return null;
  const opts = options.filter((o) => norm(o) && !/^-+\s*(please\s*)?select/i.test(o) && !/^select\b/i.test(o));
  const exact = opts.find((o) => norm(o) === v);
  if (exact) return exact;
  const syn: Record<string, string[]> = { male: ['m', 'पुरुष'], female: ['f', 'महिला', 'स्त्री'] };
  for (const o of opts) {
    const on = norm(o);
    if ((syn[on] || []).includes(v)) return o;
  }
  const contains = opts.filter((o) => norm(o).includes(v) || v.includes(norm(o)));
  return contains.length === 1 ? contains[0] : null;
}

function relationText(r: Relation | null) {
  if (!r) return '';
  if (r.kind === 'slice') return `slice(${r.start + 1}-${r.start + r.length})`;
  if (r.kind === 'first_n' || r.kind === 'last_n') return `${r.kind}(${r.n})`;
  if (r.kind === 'date_part' || r.kind === 'name_part' || r.kind === 'email_part') return `${r.kind}(${r.part})`;
  if (r.kind === 'date') return `date(${r.format})`;
  if (r.kind === 'constant') return 'constant';
  return 'whole';
}

type Planned = { f: PageField; step: PlanStep; value: string | null; note: string };

function resolveValues(fields: PageField[], steps: Map<string, PlanStep>, profile: Record<string, string>): Planned[] {
  const out: Planned[] = [];
  for (const f of fields) {
    const skip = hardSkip(f);
    if (skip) { out.push({ f, step: { fieldKey: f.fieldKey, action: 'skip', profileKey: null, relation: null, reason: skip, source: 'rules' }, value: null, note: skip }); continue; }
    if (f.humanGate === 'agree') { out.push({ f, step: { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: 'declaration: the operator reads and ticks it', source: 'rules' }, value: null, note: '' }); continue; }
    const step = steps.get(f.fieldKey);
    if (!step) { out.push({ f, step: { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: 'not planned', source: 'rules' }, value: null, note: '' }); continue; }
    if (step.action !== 'fill' || !step.relation) { out.push({ f, step, value: null, note: step.reason }); continue; }
    // A native date box only takes YYYY-MM-DD, whatever format the plan named (#466 F64).
    const relation: Relation = f.type === 'date' && (step.relation.kind === 'date' || step.relation.kind === 'identity') ? { kind: 'date', format: 'YYYY-MM-DD' } : step.relation;
    let value = applyRelation(step.profileKey ? profile[step.profileKey] : null, relation);
    if (value == null) { out.push({ f, step, value: null, note: step.profileKey && profile[step.profileKey] == null ? `profile has no ${step.profileKey}` : 'profile value does not fit this box' }); continue; }
    if (CHOICE.test(f.type) || Array.isArray(f.options)) {
      const opt = matchOption(value, f.options);
      if (opt == null) { out.push({ f, step, value: null, note: 'profile value matches none of the options' }); continue; }
      value = opt;
    }
    if (f.maxLength && value.length > f.maxLength) { out.push({ f, step, value: null, note: `value longer than the box (${value.length} > ${f.maxLength})` }); continue; }
    out.push({ f, step, value, note: '' });
  }
  return out;
}

async function fillPlanned(task: TaskRunner, tabId: number | null, planned: Planned[]) {
  const toFill = planned.filter((p) => p.value != null).slice(0, 80);
  if (!toFill.length) return new Map<string, any>();
  const out = await task({
    task: 'fill_form',
    tabId,
    fields: toFill.map((p) => ({ selector: p.f.selector, value: p.value, type: p.f.type, label: p.f.label, visualLabel: p.f.label, frameId: p.f.frameId })),
  });
  const result = out && out.payload && out.payload.result;
  const records = (result && result.records) || [];
  const bySel = new Map<string, any>();
  for (const r of records) if (r && r.selector) bySel.set(String(r.selector), r);
  // A box with no record must say why (#466 S38): the task's own error when it failed, else
  // that the extension returned nothing for it (the box was not tried).
  const err = out.status >= 400 || !result
    ? ((out.payload && out.payload.error) || 'fill_failed')
    : (result.ok === false && result.error ? String(result.error) : 'no_record');
  for (const p of toFill) if (!bySel.has(p.f.selector)) bySel.set(p.f.selector, { result: 'failed', failReason: err });
  return bySel;
}

const LANDED = new Set(['filled', 'chosen']);

export async function runPipeline(deps: PipelineDeps, args: { tabId?: number | null }) {
  const tabId = args.tabId || null;
  const notes: string[] = [];
  const startedAt = Date.now();
  const trace = (step: string, data?: any) => { try { if (deps.trace) deps.trace(step, data); } catch { /* trace only */ } };

  // look
  const read = await deps.task({ task: 'read_form', tabId });
  const page = read.payload && read.payload.result;
  if (read.status >= 400 || !page || page.ok === false) {
    return { ok: false, error: (read.payload && read.payload.error) || (page && page.error) || 'read_form_failed' };
  }
  const fields = pageFields(page.fields);
  if (!fields.length) return { ok: false, error: 'no_fields', url: page.url };
  const formKey = formKeyOf(page.url || '', fields);
  const host = (() => { try { return new URL(page.url).host; } catch { return ''; } })();

  const prof = await deps.profile();
  if (!prof) return { ok: false, error: 'profile_not_found' };
  const profile: Record<string, string> = {};
  for (const [k, v] of Object.entries(prof.fields || {})) if (!SECRET_KEY.test(k) && v != null && String(v).trim()) profile[k] = String(v);
  const shapes: Record<string, string> = {};
  for (const [k, v] of Object.entries(profile)) shapes[k] = valueShape(v);

  // plan: confirmed steps are reused; every other box goes to the AI, with its earlier
  // proposal sent as a hint only (#466 S33). Nothing a run wrote itself is trusted on the next
  // run: only a human confirmation (D2) sets `confirmed`. Stored skips are never reused (S34).
  const saved = await deps.loadPlan(formKey).catch(() => ({} as Record<string, PlanStep>));
  const steps = new Map<string, PlanStep>();
  const hints: Record<string, PlanHint> = {};
  // The form's entry in Mappings (#466 S38): a row the owner set or confirmed is applied as is;
  // any other row with a profile key is a hint for the AI. The run records back into this entry.
  let link: { key: string; entry: any } | null = null;
  if (deps.loadMappings) {
    try { link = pickMappingEntry(await deps.loadMappings(), host, fields, page.semanticFormKey || null); } catch { link = null; }
  }
  const rowKeyOf = new Map<string, string>();
  if (link) {
    for (const f of fields) {
      const hit = rowFor(link.entry, f);
      if (!hit) continue;
      rowKeyOf.set(f.fieldKey, hit[0]);
      const row = hit[1];
      if (isOwnerRow(row) && !hardSkip(f) && f.humanGate !== 'agree') {
        const unknown = !row.relation || !row.relation.kind || row.relation.kind === 'unknown';
        const rel = unknown ? { kind: 'identity' } : normalizeRelation(row.relation);
        if (rel) {
          steps.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'fill', profileKey: String(row.profileKey), relation: rel, reason: 'owner mapping', source: 'saved', confirmed: true } as any);
          continue;
        }
      }
      if (row.profileKey) hints[f.fieldKey] = { profileKey: String(row.profileKey), relation: normalizeRelation(row.relation), concept: row.canonicalKey || null };
    }
  }
  for (const f of fields) {
    if (steps.has(f.fieldKey)) continue;
    const s: any = saved[f.fieldKey];
    if (!s || s.action === 'replan') continue;
    if (s.confirmed === true && s.action === 'fill') steps.set(f.fieldKey, { ...s, source: 'saved' });
    else if (s.action === 'fill') hints[f.fieldKey] = { profileKey: s.profileKey || null, relation: s.relation || null, concept: s.concept || null };
  }
  const open = fields.filter((f) => !steps.has(f.fieldKey) && !hardSkip(f) && f.humanGate !== 'agree');
  // The whole form goes to the AI every time; boxes it is not asked about carry what was decided.
  const decided: Record<string, string> = {};
  for (const f of fields) {
    const skip = hardSkip(f);
    const s = steps.get(f.fieldKey);
    if (skip) decided[f.fieldKey] = 'skip: ' + skip;
    else if (f.humanGate === 'agree') decided[f.fieldKey] = 'declaration: the customer ticks it';
    else if (s) decided[f.fieldKey] = 'confirmed: ' + (s.profileKey || s.concept || 'value');
  }
  let path = '';
  try { const u = new URL(page.url); path = u.pathname + (u.hash || ''); } catch { /* keep empty */ }
  const planReq = { page: { title: page.title || '', host, path, navigation: navigationOf(page.fields) }, form: fields, decided, profileShapes: shapes, hints };
  let context: PlanContextStats | null = null;
  let model: string | null = null;
  let aiError: string | null = null;
  if (open.length && deps.ai) {
    let image: string | null = null;
    if (deps.vision) {
      const snap = await deps.task({ task: 'snapshot', tabId, scope: 'viewport' });
      const img = snap.payload && snap.payload.result && snap.payload.result.image;
      if (typeof img === 'string' && img) image = img.startsWith('data:') ? img : 'data:image/jpeg;base64,' + img;
    }
    const ai = await planWithAi(deps.ai, { ...planReq, assess: open, deadline: startedAt + (deps.aiBudgetMs || 40000) }, image);
    model = ai.model;
    aiError = ai.error ? String(ai.error).replace(/\s+/g, ' ').slice(0, 120) : null;
    context = ai.stats;
    if (ai.stats.notAssessed) notes.push(ai.stats.notAssessed + ' box(es) got no AI answer and are asked instead.');
    if (ai.error) notes.push('AI planner unavailable: ' + ai.error);
    for (const [k, s] of ai.steps) steps.set(k, s);
  } else if (open.length) {
    notes.push('No AI key: rule-based plan only.');
  }
  for (const f of open) {
    if (!steps.has(f.fieldKey)) steps.set(f.fieldKey, rulesStep(f, profile, f.canonicalKey || null, aiError));
  }
  trace('plan', { formKey, host, linkedMapping: link ? link.key : null, boxes: fields.length, open: open.length, aiError, model, context, decided, hints, steps: [...steps.values()] });

  // value + guard, fill, check
  let planned = resolveValues(fields, steps, profile);
  let records = await fillPlanned(deps.task, tabId, planned);

  // repair: one more AI plan for boxes that did not land, and for planned boxes the guard refused
  // (value longer than the box, no matching option, profile value missing for that key)
  const failed = planned.filter((p) => p.step.action === 'fill' && p.step.source !== 'rules'
    && (p.value == null || !LANDED.has(String((records.get(p.f.selector) || {}).result))));
  if (failed.length && deps.ai && Date.now() < startedAt + 50000) {
    const why = (p: Planned) => p.value == null ? p.note : ((records.get(p.f.selector) || {}).failReason || 'not filled');
    const note = 'These boxes could not use the first plan. ' + failed.map((p) => `box ${p.f.i}: tried ${p.step.profileKey || 'constant'} ${relationText(p.step.relation)}, result: ${why(p)}`).join('; ') + '. Choose another key, relation or option, or ask.';
    const ai = await planWithAi(deps.ai, { ...planReq, assess: failed.map((p) => p.f), note }, null);
    if (ai.steps.size) {
      for (const [k, s] of ai.steps) steps.set(k, s);
      const retry = resolveValues(failed.map((p) => p.f), steps, profile);
      const changed = retry.filter((r) => {
        const before = failed.find((x) => x.f.fieldKey === r.f.fieldKey);
        return r.value == null || !before || r.value !== before.value;
      });
      const again = await fillPlanned(deps.task, tabId, changed);
      for (const [sel, r] of again) records.set(sel, r);
      planned = planned.map((p) => changed.find((r) => r.f.fieldKey === p.f.fieldKey) || p);
    }
  }

  // results, questions, save
  const rows: any[] = [];
  const questions: any[] = [];
  const keep: Record<string, PlanStep> = {};
  let filled = 0, failedCount = 0;
  for (const p of planned) {
    const rec = records.get(p.f.selector);
    const landed = rec && LANDED.has(String(rec.result));
    let result = p.step.action === 'skip' ? 'skipped' : p.value == null ? 'asked' : landed ? 'filled' : 'failed';
    if (result === 'filled') filled++;
    if (result === 'failed') failedCount++;
    rows.push({
      label: p.f.label, section: p.f.heading || undefined, selector: p.f.selector,
      result, profileKey: p.step.profileKey, relation: relationText(p.step.relation) || undefined,
      value: p.value != null ? maskValue(p.value) : undefined,
      reason: result === 'failed' ? ((rec && rec.failReason) || 'did not land') : (p.note || p.step.reason || undefined),
      source: p.step.source, review: p.step.review || undefined,
    });
    if (result === 'asked' || result === 'failed') questions.push({ label: p.f.label, section: p.f.heading || undefined, selector: p.f.selector, why: result === 'failed' ? 'did not take the value; please fill it' : (p.note || p.step.reason) });
    // Stored as an unconfirmed proposal with its real source; a replayed confirmed step keeps
    // `saved`. Skips are not stored (S34). A confirmed step that failed is sent back to replan.
    if (result === 'filled' && p.step.source === 'ai') keep[p.f.fieldKey] = { ...p.step, confirmed: false } as any;
    else if (result === 'failed' && p.step.source === 'saved') keep[p.f.fieldKey] = { ...p.step, action: 'replan' as any, confirmed: false } as any;
  }
  try { await deps.savePlan(formKey, keep, failedCount === 0); } catch (e: any) { notes.push('plan not saved: ' + (e && e.message)); }
  // The in-page fill recorded every box it saw (POST /mappings/:formKey); popup Fill on the
  // pipeline must keep doing that, or the Mappings panel stops growing (#466 S38). Rows stay
  // 'agent' proposals: nothing here is trusted for planning until the owner confirms it.
  if (deps.recordMappings) {
    const updates: Record<string, any> = {};
    for (const p of planned) {
      const result = p.step.action === 'skip' ? 'skipped' : p.value == null ? 'asked' : LANDED.has(String((records.get(p.f.selector) || {}).result)) ? 'filled' : 'failed';
      const key = p.step.action === 'fill' && p.step.profileKey ? p.step.profileKey : null;
      updates[rowKeyOf.get(p.f.fieldKey) || p.f.fieldKey] = {
        profileKey: key,
        relation: key && p.step.relation ? p.step.relation : (key ? { kind: 'unknown' } : null),
        label: p.f.label || p.f.selector,
        type: p.f.type,
        order: p.f.i,
        options: Array.isArray(p.f.options) ? p.f.options.slice(0, 200) : null,
        section: p.f.heading || null,
        selector: p.f.selector,
        canonicalKey: p.f.canonicalKey || null,
        humanGate: p.f.humanGate || null,
        needsReview: result !== 'filled',
        delta: { fills: result === 'filled' ? 1 : 0, corrections: 0 },
      };
    }
    try {
      // One entry per form: the linked one, else the extension's form key, else the pipeline's.
      const target = link ? link.key : (page.semanticFormKey || formKey);
      const meta: Record<string, any> = { hostname: host.replace(/:\d+$/, ''), title: page.title || '', lastSeen: new Date().toISOString().slice(0, 10), syncVersion: 3 };
      if (!link) meta.recordedBy = 'pipeline';
      await deps.recordMappings(target, updates, meta);
    } catch (e: any) { notes.push('mappings not recorded: ' + (e && e.message)); }
  }

  return {
    ok: true,
    url: page.url,
    formKey,
    model,
    // How much of the form the AI saw and answered (#466 S4 S6).
    context,
    filled,
    failed: failedCount,
    asked: questions.length - failedCount,
    fields: rows,
    questions,
    notes,
  };
}
