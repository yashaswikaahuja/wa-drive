/** Derived values for the /demo prototype (pure functions over the store). */
import { FORMS, type Doc, type Person, type Sender } from './data';

export const NO_DETAILS = ['photo', 'signature', 'form'] as const;
export const isImageOnly = (d: Doc) => (NO_DETAILS as readonly string[]).includes(d.kind);

export const familyOf = (persons: Person[], phone: string) => persons.filter((p) => p.phone === phone);
export const docsOf = (docs: Doc[], phone: string) => docs.filter((d) => d.phone === phone).sort((a, b) => b.at - a.at);

/** A WhatsApp name the operator can read: letters in it, not "." or only emoji. */
export const readableWaName = (n: string) => (/[\p{L}]{2,}/u.test(n) ? n.trim() : '');

/** The name shown for a phone: the saved person (Self first), else the WhatsApp name, else the number. */
export function phoneLabel(phone: string, persons: Person[], senders: Sender[]) {
  const fam = familyOf(persons, phone);
  const main = fam.find((p) => p.relation === 'Self') || fam[0];
  if (main) return { title: main.name, named: true, family: fam.length };
  const wa = senders.find((s) => s.phone === phone)?.waName || '';
  return { title: readableWaName(wa) || phone, named: false, family: 0 };
}

export interface ChatSummary {
  phone: string;
  total: number;
  unseen: number;
  needsType: number;
  unsorted: number;
  toRead: number;
  /** Files that need a type or a person. */
  toSort: number;
  last: number;
}

export function chatSummary(docs: Doc[], phone: string): ChatSummary {
  const list = docs.filter((d) => d.phone === phone);
  return {
    phone,
    total: list.length,
    unseen: list.filter((d) => d.unseen).length,
    needsType: list.filter((d) => d.kind === 'unknown').length,
    unsorted: list.filter((d) => !d.personId).length,
    toRead: list.filter((d) => d.personId && !d.read && d.kind !== 'unknown' && !isImageOnly(d)).length,
    toSort: list.filter((d) => d.kind === 'unknown' || !d.personId).length,
    last: Math.max(0, ...list.map((d) => d.at)),
  };
}

export function readiness(p: Person, docs: Doc[], formId: string) {
  const form = FORMS.find((f) => f.id === formId)!;
  const mine = docs.filter((d) => d.personId === p.id);
  const missing = form.needs.filter((k) => !p.details[k]);
  const docsMissing = form.docs.filter((k) => !mine.some((d) => d.kind === k));
  return { form, missing, docsMissing, have: form.needs.length - missing.length, total: form.needs.length };
}

export function bestForms(p: Person, docs: Doc[], n = 4) {
  return FORMS.map((f) => readiness(p, docs, f.id)).sort((a, b) => b.have / b.total - a.have / a.total || a.missing.length - b.missing.length).slice(0, n);
}

/** Ready = the closest form has at least 80% of its details saved (the rest is typed in the form). */
export const isReady = (p: Person, docs: Doc[]) => { const b = bestForms(p, docs, 1)[0]; return !!b && b.have / b.total >= 0.8 && p.conflicts.length === 0; };
export const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

export function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export function dayLabel(at: number): string {
  const d = new Date(at).toDateString();
  if (d === new Date().toDateString()) return 'Today';
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export const initials = (name: string) => {
  const w = name.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return w.length ? w.slice(0, 2).map((x) => x[0]).join('').toUpperCase() : '#';
};
