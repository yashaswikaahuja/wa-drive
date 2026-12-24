/**
 * What the profile screen shows: every schema field of every section (filled or not), plus keys the
 * documents added (placed by `buildVisibleSections`). Pure; no React.
 */
import { buildVisibleSections, flattenProfileData, labelForProfileKey, PROFILE_SCHEMA } from '../../../shared/profileSchema';

export interface FieldView {
  key: string;
  label: string;
  required: boolean;
  value: string;
  fromDocument: boolean;
  needsReview: boolean;
}

export interface SectionView {
  id: string;
  title: string;
  fields: FieldView[];
  filled: number;
  /** Open on first view: it has a value, or it is one most forms need. */
  openByDefault: boolean;
}

const ALWAYS_OPEN = new Set(['personal', 'identity', 'contact']);

function meta(raw: any) {
  const o = raw && typeof raw === 'object' ? raw : null;
  return {
    fromDocument: !!o && (!!o.documentId || o.source === 'document' || o.source === 'ai'),
    needsReview: !!o?.needsReview,
  };
}

export function buildProfile(data: Record<string, any>): { sections: SectionView[]; flat: Record<string, string> } {
  const flat = flattenProfileData(data || {});
  const visible = buildVisibleSections(data || {});
  const view = (key: string, label: string, required = false): FieldView => ({ key, label, required, value: flat[key] || '', ...meta(data?.[key]) });

  const sections: SectionView[] = PROFILE_SCHEMA.map((s) => {
    const extra = visible.find((v) => v.id === s.id)?.extraKeys || [];
    const fields = [
      ...s.fields.map((f) => view(f.key, f.label, !!f.required)),
      ...extra.filter((k) => !s.fields.some((f) => f.key === k) && flat[k])
        .map((k) => view(k, k.replace(/_(10th|12th|grad)$/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()))),
    ];
    const filled = fields.filter((f) => f.value).length;
    return { id: s.id, title: s.title, fields, filled, openByDefault: ALWAYS_OPEN.has(s.id) || filled > 0 };
  });

  for (const v of visible.filter((x) => x.dynamic)) {
    const fields = v.fields.filter((f) => flat[f.key]).map((f) => view(f.key, f.label || labelForProfileKey(f.key)));
    if (fields.length) sections.push({ id: v.id, title: v.title, fields, filled: fields.length, openByDefault: true });
  }
  return { sections, flat };
}

/** Short section names, so "Board" in a list of chips reads as "10th board". */
const SHORT: Record<string, string> = { education_10th: '10th', education_12th: '12th', education_grad: 'Graduation' };

/** Required fields with no value, and filled values flagged for review, for the "Needs attention" card. */
export function attention(sections: SectionView[]) {
  const all = sections.flatMap((s) => s.fields.map((f) => ({
    ...f, section: s.id, label: SHORT[s.id] ? `${SHORT[s.id]} ${f.label.toLowerCase()}` : f.label,
  })));
  const required = all.filter((f) => f.required);
  return {
    missing: required.filter((f) => !f.value),
    review: all.filter((f) => f.value && f.needsReview),
    requiredTotal: required.length,
    requiredFilled: required.filter((f) => f.value).length,
  };
}

/** "father name" -> "father_name" for a field the operator adds by hand. */
export function fieldKeyFrom(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, '_').replace(/^_+|_+$/g, '');
}
