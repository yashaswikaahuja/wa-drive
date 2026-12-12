/**
 * The whole form as the AI planner sees it (#466 S3-S6: "the AI must get complete context").
 *
 * Two parts in every request:
 *   form   every box on the page, in page order: number, label, section, type, and for boxes
 *          the AI is not asked about now, what was already decided ("confirmed: father_name",
 *          "skip: CAPTCHA"). This is the context: the AI sees the whole form, every time.
 *   boxes  the boxes to decide now, with all evidence the extractor found: every label it saw
 *          (visible label, nearby text, placeholder, aria label), the control's id and name
 *          ("txtFatherName" is strong evidence), required mark, rules (max length, digits,
 *          pattern), the extractor's own guess, which box it depends on, and the options.
 *
 * Nothing is silently dropped:
 *   - options are sent in full up to OPTION_FULL; a longer list (states, districts) goes as its
 *     count, the first and last options, and a note that the filler matches the value itself;
 *   - large forms are split into batches by section, each batch repeats the full `form` list;
 *   - every asked box must come back with a step. Missing ones are asked again once, then
 *     become `ask` with askKind `not_assessed`, visible to the operator.
 * The completeness numbers go back in the pipeline result (`context`).
 */
import type { PageField } from './planner.js';

export const OPTION_FULL = 60;
export const BATCH_SIZE = 40;

export type PageInfo = {
  title: string;
  host: string;
  path?: string;
  /** Visible buttons and step links ("Save & Next", "Basic Information", "Payment"). */
  navigation?: string[];
};

export function optionsForPrompt(options: string[] | null | undefined) {
  if (options === undefined || options === null) return undefined;
  if (!Array.isArray(options)) return 'loaded later';
  const clean = options.map((o) => String(o).slice(0, 80)).filter((o) => o && !/^-*\s*(please\s*)?select\b/i.test(o));
  if (clean.length <= OPTION_FULL) return clean;
  return {
    count: clean.length,
    first: clean.slice(0, 20),
    last: clean.slice(-5),
    note: 'long list: map the box to a profile key; the filler picks the matching option',
  };
}

/** Ordered sections of the page with how many boxes each holds. */
export function sectionsOf(fields: PageField[]) {
  const out: { name: string; boxes: number }[] = [];
  const at = new Map<string, number>();
  for (const f of fields) {
    const name = (f.heading || '').slice(0, 140);
    if (!at.has(name)) { at.set(name, out.length); out.push({ name, boxes: 0 }); }
    out[at.get(name)!].boxes++;
  }
  return out;
}

export function formLine(f: PageField, decided?: string) {
  return {
    i: f.i,
    label: f.label.slice(0, 120),
    section: f.heading ? f.heading.slice(0, 100) : undefined,
    type: f.type,
    decided: decided || undefined,
  };
}

export function boxDetail(f: PageField, hint?: { profileKey: string | null; relation: any; concept?: string | null }) {
  const also = (f.alsoCalled || []).filter((s) => s && s !== f.label).slice(0, 4).map((s) => s.slice(0, 120));
  const rules = f.rules && typeof f.rules === 'object' ? { ...f.rules } : null;
  if (rules) delete (rules as any).upload;
  return {
    i: f.i,
    label: f.label.slice(0, 160),
    alsoCalled: also.length ? also : undefined,
    id: f.idAttr || undefined,
    name: f.nameAttr && f.nameAttr !== f.idAttr ? f.nameAttr : undefined,
    type: f.type,
    section: f.heading ? f.heading.slice(0, 140) : '',
    required: f.required || undefined,
    rules: rules && Object.keys(rules).length ? rules : undefined,
    maxLength: f.maxLength || undefined,
    placeholder: f.placeholder ? f.placeholder.slice(0, 80) : undefined,
    extractorGuess: f.canonicalKey || undefined,
    dependsOn: f.dependsOn || undefined,
    options: optionsForPrompt(f.options),
    locked: f.disabled || undefined,
    previous: hint ? { profileKey: hint.profileKey, relation: hint.relation, concept: hint.concept || undefined } : undefined,
  };
}

/** Split the boxes to assess into batches, keeping sections together where possible. */
export function batchesOf<T extends PageField>(assess: T[], size = BATCH_SIZE): T[][] {
  if (assess.length <= size) return assess.length ? [assess] : [];
  const out: T[][] = [];
  let cur: T[] = [];
  let curSection: string | null = null;
  for (const f of assess) {
    const sec = f.heading || '';
    const sectionChanged = curSection !== null && sec !== curSection;
    if (cur.length >= size || (sectionChanged && cur.length >= size * 0.6)) { out.push(cur); cur = []; }
    cur.push(f);
    curSection = sec;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Output budget for one batch: about 90 tokens per step plus headroom, bounded. */
export function maxTokensFor(boxes: number) {
  return Math.max(1024, Math.min(8000, 300 + boxes * 90));
}
