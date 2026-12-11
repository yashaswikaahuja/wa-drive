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
};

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
  '  {"kind":"constant","value":"<one of the box options>"} only for a dropdown/radio whose answer follows from the form itself (e.g. applicant category INDIVIDUAL for a person).',
  '- Use the section heading: a "Name" under a father/mother/relative/guardian section is that person\'s name, not the applicant\'s. 10th and 12th sections are different.',
  '- Respect max length: a value must fit the box.',
  '- action "ask" when the profile has no key for the box, or the answer depends on this application (purpose, preferences, choices the customer must make). Give a short reason the operator will read.',
  '- action "skip" for search boxes, language pickers, CAPTCHA, OTP, passwords, uploads, declarations the operator must read, and locked boxes.',
  '- Never guess a person\'s data. Prefer ask over a wrong fill.',
  'Return only JSON: {"steps":[{"i":<box number>,"action":"fill"|"ask"|"skip","profileKey":<key or null>,"relation":<relation or null>,"reason":"<short>"}]}',
].join('\n');

export function buildPlanPrompt(page: { title: string; host: string }, fields: PageField[], profileShapes: Record<string, string>, note?: string) {
  const boxes = fields.map((f) => ({
    i: f.i,
    label: f.label.slice(0, 160),
    type: f.type,
    section: f.heading ? f.heading.slice(0, 140) : '',
    options: Array.isArray(f.options) ? f.options.slice(0, 25).map((o) => String(o).slice(0, 80)) : (f.options === null ? undefined : 'loaded later'),
    maxLength: f.maxLength || undefined,
    placeholder: f.placeholder ? f.placeholder.slice(0, 60) : undefined,
    locked: f.disabled || undefined,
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
    if (action !== 'fill') {
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action, profileKey: null, relation: null, reason, source: 'ai' });
      continue;
    }
    const relation = normalizeRelation(s.relation);
    const key = s.profileKey == null ? null : String(s.profileKey);
    const constOk = relation && relation.kind === 'constant' && Array.isArray(f.options)
      && f.options.some((o) => String(o).trim().toLowerCase() === relation.value.trim().toLowerCase());
    if (relation && relation.kind === 'constant') {
      if (!constOk) { out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: reason || 'choice not in the options', source: 'ai' }); continue; }
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'fill', profileKey: null, relation, reason, source: 'ai', review: true });
      continue;
    }
    if (!relation || !key || !profileKeys.has(key)) {
      out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'ask', profileKey: null, relation: null, reason: reason || 'no matching profile value', source: 'ai' });
      continue;
    }
    out.set(f.fieldKey, { fieldKey: f.fieldKey, action: 'fill', profileKey: key, relation, reason, source: 'ai' });
  }
  return out;
}

export async function planWithAi(ai: AiCall, page: { title: string; host: string }, fields: PageField[], profileShapes: Record<string, string>, image: string | null, note?: string) {
  if (!fields.length) return { steps: new Map<string, PlanStep>(), model: null, error: null };
  const prompt = buildPlanPrompt(page, fields, profileShapes, note);
  const res = await ai({ system: prompt.system, user: prompt.user, image });
  if (!res || !res.ok) return { steps: new Map<string, PlanStep>(), model: res && res.model || null, error: (res && res.error) || 'ai_unavailable' };
  return { steps: parsePlan(res.content, fields, new Set(Object.keys(profileShapes))), model: res.model || null, error: null };
}
