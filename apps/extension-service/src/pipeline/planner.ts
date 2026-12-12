/**
 * AI planner: decides, for every box of a form, which profile key fills it and how
 * (relation), or that the operator must answer it.
 *
 * What the AI sees: page title, host, each box's label, type, options, section heading,
 * max length, placeholder and locked state; the names of the profile keys with the SHAPE of
 * each value ("12 digits", "date"); optionally a screenshot of the form taken before this run
 * typed anything. It never sees profile values.
 */
import { normalizeRelation, type Relation } from './relations.js';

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
  askKind?: 'no_profile_concept' | 'ambiguous' | null;
};

/**
 * Concepts whose answer follows from the form itself, never from the person. A `constant` is
 * allowed only for these; everything else (citizenship, category, religion …) is the customer's
 * data and becomes an ask (#466 S28, default deny).
 */
export const FORM_DERIVED_CONCEPTS = new Set(['applicant_type', 'entity_type', 'applying_for', 'application_mode']);
const PERSON_WORDS = /citizen|nationality|category|caste|religion|nativity|domicile|gender|marital|minority|disab|ex.?serviceman|birth|name|father|mother|spouse|husband|address|district|mobile|phone|e-?mail|aadha+r|income|qualification|\b(sex|dob|age|pan|state)\b/i;

export type AiCall = (req: { system: string; user: string; image?: string | null }) => Promise<{ ok: boolean; content: string | null; error?: string | null; model?: string }>;

const SYSTEM = [
  'You map the boxes of one Indian government or service web form to a customer profile, the way an experienced cyber cafe operator reads the form on screen.',
  'For every box return one step. Rules:',
  '- profileKey must be one of the listed profile keys, or null.',
  '- relation says how the profile value fits the box:',
  '  {"kind":"identity"} whole value;',
  '  {"kind":"slice","start":S,"length":L} characters S..S+L-1 of the value with spaces and dashes removed (use for one number split over several boxes, e.g. Aadhaar 12 digits in three 4-character boxes: start 0, 4, 8);',
  '  {"kind":"first_n","n":N} / {"kind":"last_n","n":N};',
  '  {"kind":"date_part","part":"day"|"month"|"year"} for separate day/month/year boxes;',
  '  {"kind":"date","format":"DD/MM/YYYY"|"DD-MM-YYYY"|"DD.MM.YYYY"|"YYYY-MM-DD"|"MM/DD/YYYY"|"DD/MM/YY"} for one date box, using the format the box asks for;',
  '  {"kind":"name_part","part":"first"|"middle"|"last"} when the form splits a full name;',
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

export function buildPlanPrompt(page: { title: string; host: string }, fields: PageField[], profileShapes: Record<string, string>, note?: string, hints?: Record<string, PlanHint>) {
  const boxes = fields.map((f) => ({
    i: f.i,
    label: f.label.slice(0, 160),
    type: f.type,
    section: f.heading ? f.heading.slice(0, 140) : '',
    options: Array.isArray(f.options) ? f.options.slice(0, 25).map((o) => String(o).slice(0, 80)) : (f.options === null ? undefined : 'loaded later'),
    maxLength: f.maxLength || undefined,
    placeholder: f.placeholder ? f.placeholder.slice(0, 60) : undefined,
    locked: f.disabled || undefined,
    previous: hints && hints[f.fieldKey] ? { profileKey: hints[f.fieldKey].profileKey, relation: hints[f.fieldKey].relation, concept: hints[f.fieldKey].concept || undefined } : undefined,
  }));
  const user = JSON.stringify({
    page: { title: page.title.slice(0, 120), host: page.host },
    profileKeys: profileShapes,
    boxes,
    note: note || undefined,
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

export async function planWithAi(ai: AiCall, page: { title: string; host: string }, fields: PageField[], profileShapes: Record<string, string>, image: string | null, note?: string, hints?: Record<string, PlanHint>) {
  if (!fields.length) return { steps: new Map<string, PlanStep>(), model: null, error: null };
  const prompt = buildPlanPrompt(page, fields, profileShapes, note, hints);
  const res = await ai({ system: prompt.system, user: prompt.user, image });
  if (!res || !res.ok) return { steps: new Map<string, PlanStep>(), model: res && res.model || null, error: (res && res.error) || 'ai_unavailable' };
  return { steps: parsePlan(res.content, fields, new Set(Object.keys(profileShapes))), model: res.model || null, error: null };
}
