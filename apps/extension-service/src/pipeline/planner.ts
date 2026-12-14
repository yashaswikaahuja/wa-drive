/**
 * AI planner: decides, for every box of a form, which profile key fills it and how
 * (relation), or that the operator must answer it.
 *
 * What the AI sees (form-context.ts, #466 S3-S6): the whole form every time (every box with its
 * section and what is already decided), and for the boxes to decide all evidence the extractor
 * found (labels, nearby text, id/name, required, rules, extractor guess, dependsOn, options);
 * the page's sections and navigation; the names of the profile keys with the SHAPE of each value
 * ("12 digits", "date"); optionally a screenshot taken before this run typed anything. It never
 * sees profile values.
 */
import { normalizeRelation, type Relation } from './relations.js';
import { batchesOf, boxDetail, formLine, maxTokensFor, sectionsOf, type PageInfo } from './form-context.js';

export type PageField = {
  i: number;
  selector: string;
  label: string;
  type: string;
  heading: string;
  options: string[] | null;
  maxLength: number | null;
  placeholder: string;
  disabled: boolean;
  frameId: number | null;
  humanGate: string | null;
  canonicalKey?: string | null;
  fieldKey: string;
  /** Other labels the extractor saw for this box: nearby text, aria label, placeholder. */
  alsoCalled?: string[];
  idAttr?: string;
  nameAttr?: string;
  required?: boolean;
  rules?: Record<string, any> | null;
  dependsOn?: string | null;
};

export type PlanStep = {
  fieldKey: string;
  action: 'fill' | 'ask' | 'skip';
  profileKey: string | null;
  relation: Relation | null;
  reason: string;
  source: 'saved' | 'ai' | 'rules';
  review?: boolean;
  /** What the box means ("gender", "applicant_type"), named by the planner for every step. */
  concept?: string | null;
  /** For ask: the profile really lacks the data, or the evidence is not enough to decide. */
  askKind?: 'no_profile_concept' | 'ambiguous' | 'not_assessed' | null;
};

/**
 * Concepts whose answer follows from the form itself, never from the person. A `constant` is
 * allowed only for these; everything else (citizenship, category, religion …) is the customer's
 * data and becomes an ask (#466 S28, default deny).
 */
export const FORM_DERIVED_CONCEPTS = new Set(['applicant_type', 'entity_type', 'applying_for', 'application_mode']);
const PERSON_WORDS = /citizen|nationality|category|caste|religion|nativity|domicile|gender|marital|minority|disab|ex.?serviceman|birth|name|father|mother|spouse|husband|address|district|mobile|phone|e-?mail|aadha+r|income|qualification|\b(sex|dob|age|pan|state)\b/i;

export type AiCall = (req: { system: string; user: string; image?: string | null; maxTokens?: number }) => Promise<{ ok: boolean; content: string | null; error?: string | null; model?: string }>;

const SYSTEM = [
  'You map the boxes of one Indian government or service web form to a customer profile, the way an experienced cyber cafe operator reads the form on screen.',
  'The request has "form": the boxes of the sections you decide now and their neighbour sections, in page order, for context (other sections appear only in page.sections; boxes with "decided" are already settled, do not return steps for them), and "boxes": the boxes to decide now, with all the evidence found for each. Return exactly one step for every box in "boxes". Rules:',
  '- Read the whole form before deciding: the order of boxes, the sections and the neighbours tell you what a box means (a "Name" right after "Father\'s Details" is the father\'s name).',
  '- Use every piece of evidence: "alsoCalled" (other labels seen near the box), "id"/"name" of the control (txtFatherName, mobile_no), "required", "rules", "placeholder" and "extractorGuess" (a hint, not a decision).',
  '- profileKey must be one of the listed profile keys, or null.',
  '- relation says how the profile value fits the box:',
  '  {"kind":"identity"} whole value;',
  '  {"kind":"slice","start":S,"length":L} characters S..S+L-1 of the value with spaces and dashes removed (use for one number split over several boxes, e.g. Aadhaar 12 digits in three 4-character boxes: start 0, 4, 8);',
  '  {"kind":"first_n","n":N} / {"kind":"last_n","n":N};',
  '  {"kind":"date_part","part":"day"|"month"|"year"} for separate day/month/year boxes;',
  '  {"kind":"date","format":"DD/MM/YYYY"|"DD-MM-YYYY"|"DD.MM.YYYY"|"YYYY-MM-DD"|"MM/DD/YYYY"|"DD/MM/YY"} for one date box, using the format the box asks for;',
  '  {"kind":"name_part","part":"first"|"middle"|"last"} when the form splits a full name;',
  '  {"kind":"email_part","part":"local"|"domain"} when the form splits an email into a user-name box and a domain box or dropdown ("name" @ "gmail.com"); a full email box elsewhere on the form, such as Confirm Email, still takes identity;',
  '  {"kind":"constant","value":"<one of the box options>"} only when the answer follows from the form itself and never from the person (e.g. applicant type INDIVIDUAL); set "concept" to one of applicant_type, entity_type, applying_for, application_mode. Citizenship, category, religion, caste, nativity and every other fact about the customer are never constants.',
  '- A dropdown or radio about the customer (gender, category, state …) takes the profile key with {"kind":"identity"}: the filler matches the profile value to the options itself ("M", "male", "पुरुष" all pick Male). Do not ask just because the box is a dropdown.',
  '- A box of type "date" is a native date picker: use {"kind":"date","format":"YYYY-MM-DD"}; the filler formats it.',
  '- Every step names "concept": what the box asks for in snake_case (gender, father_name, applicant_type, captcha …), also for ask and skip.',
  '- Use the section heading: a "Name" under a father/mother/relative/guardian section is that person\'s name, not the applicant\'s. 10th and 12th sections are different.',
  '- Respect max length: a value must fit the box.',
  '- action "ask" when the profile has no key for the box ("askKind":"no_profile_concept"), or when more than one reading is plausible or the answer depends on this application (purpose, preferences, choices the customer must make) ("askKind":"ambiguous"). Give a short reason the operator will read.',
  '- action "skip" for search boxes, language pickers, CAPTCHA, OTP, passwords, uploads, declarations the operator must read, and locked boxes. A confirm box ("Confirm Mobile", "Re-enter Email") is not a duplicate: fill it with the same key and relation as the box it confirms.',
  '- A box may carry \"previous\": an earlier, unconfirmed proposal. Use it as a hint only; keep it when the box still supports it, change it when it does not.',
  '- Never guess a person\'s data. Prefer ask over a wrong fill.',
  'Return only JSON: {"steps":[{"i":<box number>,"action":"fill"|"ask"|"skip","concept":"<snake_case>","profileKey":<key or null>,"relation":<relation or null>,"askKind":<"no_profile_concept"|"ambiguous"|null>,"reason":"<short>"}]}',
].join('\n');

/** An earlier proposal for a box, sent as context only: the AI decides again (#466 S33). */
export type PlanHint = { profileKey: string | null; relation: Relation | null; concept?: string | null };

/** What the planner is asked in one request. */
export type PlanRequest = {
  page: PageInfo;
  /** Every box on the page, in order: the form as context. */
  form: PageField[];
  /** The boxes to decide in this request. */
  assess: PageField[];
  /** Boxes already settled, by fieldKey: "confirmed: father_name", "skip: CAPTCHA". */
  decided?: Record<string, string>;
  profileShapes: Record<string, string>;
  note?: string;
  hints?: Record<string, PlanHint>;
  /** Epoch ms after which no further batch is sent (the caller's answer is due). */
  deadline?: number;
};

/**
 * The form lines sent with a batch: every box of the sections this batch decides, plus the
 * section before and after (a "Name" after "Father's Details" needs its neighbours). Other
 * sections go as their name and box count in `page.sections`, so a request no longer repeats the
 * whole form for every batch (#466 S39: five batches of a 170-box form were 44,000 tokens).
 */
export function formLinesFor(form: PageField[], assessKeys: Set<string>, decided: Record<string, string>) {
  const order: string[] = [];
  for (const f of form) { const h = f.heading || ''; if (order[order.length - 1] !== h) order.push(h); }
  const near = new Set<string>();
  for (const f of form) {
    if (!assessKeys.has(f.fieldKey)) continue;
    const at = order.indexOf(f.heading || '');
    for (const j of [at - 1, at, at + 1]) if (j >= 0 && j < order.length) near.add(order[j]);
  }
  return form.filter((f) => near.has(f.heading || '')).map((f) => formLine(f, assessKeys.has(f.fieldKey) ? undefined : (decided[f.fieldKey] || 'not asked now')));
}

export function buildPlanPrompt(req: PlanRequest) {
  const assessKeys = new Set(req.assess.map((f) => f.fieldKey));
  const decided = req.decided || {};
  const user = JSON.stringify({
    page: {
      title: String(req.page.title || '').slice(0, 160),
      host: req.page.host,
      path: req.page.path ? String(req.page.path).slice(0, 160) : undefined,
      sections: sectionsOf(req.form),
      navigation: req.page.navigation && req.page.navigation.length ? req.page.navigation.slice(0, 20).map((s) => String(s).slice(0, 60)) : undefined,
      boxesOnPage: req.form.length,
    },
    profileKeys: req.profileShapes,
    form: formLinesFor(req.form, assessKeys, decided),
    boxes: req.assess.map((f) => boxDetail(f, req.hints && req.hints[f.fieldKey])),
    note: req.note || undefined,
  });
  return { system: SYSTEM, user };
}

/** Parse the AI answer into steps for the given fields; anything invalid becomes "ask". */
export function parsePlan(content: string | null, fields: PageField[], profileKeys: Set<string>): Map<string, PlanStep> {
  const out = new Map<string, PlanStep>();
  let data: any = null;
  try {
    const raw = String(content || '');
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    data = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw);
  } catch { data = null; }
  const steps = data && Array.isArray(data.steps) ? data.steps : [];
  const byI = new Map(fields.map((f) => [f.i, f]));
  for (const s of steps) {
    const f = byI.get(Number(s && s.i));
    if (!f) continue;
    const action = s.action === 'fill' || s.action === 'skip' ? s.action : 'ask';
    const reason = String((s && s.reason) || '').slice(0, 160);
    const concept = s && typeof s.concept === 'string' && s.concept.trim() ? s.concept.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 60) : null;
    const askKind = s && (s.askKind === 'no_profile_concept' || s.askKind === 'ambiguous') ? s.askKind : null;
    if (action !== 'fill') {
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action, profileKey: null, relation: null, reason, source: 'ai', concept, askKind: action === 'ask' ? (askKind || 'ambiguous') : null });
      continue;
    }
    const relation = normalizeRelation(s.relation);
    const key = s.profileKey == null ? null : String(s.profileKey);
    const constOk = relation && relation.kind === 'constant' && Array.isArray(f.options)
      && f.options.some((o) => String(o).trim().toLowerCase() === relation.value.trim().toLowerCase());
    if (relation && relation.kind === 'constant') {
      if (!constOk) { out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: reason || 'choice not in the options', source: 'ai', concept, askKind: 'ambiguous' }); continue; }
      // Default deny: a constant needs a form-derived concept, and the box must not ask about the person.
      if (!concept || !FORM_DERIVED_CONCEPTS.has(concept) || PERSON_WORDS.test(f.label)) {
        out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: 'about the customer: ask, do not assume', source: 'ai', concept, askKind: 'no_profile_concept', review: true });
        continue;
      }
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'fill', profileKey: null, relation, reason, source: 'ai', review: true, concept });
      continue;
    }
    if (!relation || !key || !profileKeys.has(key)) {
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: reason || 'no matching profile value', source: 'ai', concept, askKind: 'no_profile_concept' });
      continue;
    }
    out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'fill', profileKey: key, relation, reason, source: 'ai', concept });
  }
  return out;
}

export type PlanContextStats = {
  boxesOnPage: number;
  assessed: number;
  batches: number;
  aiCalls: number;
  retried: number;
  notAssessed: number;
  longOptionLists: number;
};

/**
 * Plan the boxes in `req.assess` with the whole form as context. Large forms go in batches by
 * section; every batch carries the full `form` list. A box the AI did not answer is asked once
 * more; if it is still missing it becomes an `ask` with askKind `not_assessed` (#466 S4, S6).
 */
export async function planWithAi(ai: AiCall, req: PlanRequest, image: string | null) {
  const steps = new Map<string, PlanStep>();
  const stats: PlanContextStats = {
    boxesOnPage: req.form.length, assessed: req.assess.length, batches: 0, aiCalls: 0, retried: 0, notAssessed: 0,
    longOptionLists: req.assess.filter((f) => Array.isArray(f.options) && f.options.length > 60).length,
  };
  if (!req.assess.length) return { steps, model: null as string | null, error: null as string | null, stats };
  const keys = new Set(Object.keys(req.profileShapes));
  let model: string | null = null;
  let error: string | null = null;
  const batches = batchesOf(req.assess);
  stats.batches = batches.length;
  let timedOut = false;
  for (let b = 0; b < batches.length; b++) {
    if (req.deadline && Date.now() > req.deadline) { timedOut = true; break; }
    const batch = batches[b];
    const prompt = buildPlanPrompt({ ...req, assess: batch });
    stats.aiCalls++;
    const res = await ai({ system: prompt.system, user: prompt.user, image: b === 0 ? image : null, maxTokens: maxTokensFor(batch.length) });
    if (!res || !res.ok) { error = (res && res.error) || 'ai_unavailable'; model = (res && res.model) || model; break; }
    model = res.model || model;
    for (const [k, s] of parsePlan(res.content, batch, keys)) steps.set(k, s);
    const missing = batch.filter((f) => !steps.has(f.fieldKey));
    if (missing.length) {
      stats.retried += missing.length;
      const again = buildPlanPrompt({ ...req, assess: missing, note: [req.note, 'Your last answer had no step for these boxes. Return one step for each of them.'].filter(Boolean).join(' ') });
      stats.aiCalls++;
      const res2 = await ai({ system: again.system, user: again.user, image: null, maxTokens: maxTokensFor(missing.length) });
      if (res2 && res2.ok) for (const [k, s] of parsePlan(res2.content, missing, keys)) steps.set(k, s);
    }
  }
  if (!error) {
    for (const f of req.assess) {
      if (steps.has(f.fieldKey)) continue;
      stats.notAssessed++;
      steps.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: timedOut ? 'planning ran out of time; press Fill again' : 'the AI gave no answer for this box', source: 'ai', askKind: 'not_assessed' });
    }
  }
  return { steps, model, error, stats };
}
