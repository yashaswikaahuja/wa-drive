/**
 * Relations: how one box takes its value from one profile value.
 *
 * The planner (saved plan or AI) says which profile key and which relation each box uses.
 * The value itself is computed here, on the server, from the stored profile. It never goes to
 * the AI. A relation that cannot be applied returns null, and the box becomes a question.
 */

export type Relation =
  | { kind: 'identity' }
  | { kind: 'slice'; start: number; length: number }
  | { kind: 'first_n'; n: number }
  | { kind: 'last_n'; n: number }
  | { kind: 'date_part'; part: 'day' | 'month' | 'year' }
  | { kind: 'date'; format: string }
  | { kind: 'name_part'; part: 'first' | 'middle' | 'last' }
  /** One email split over a user-name box and a domain box or dropdown (IBPS, #466 F45). */
  | { kind: 'email_part'; part: 'local' | 'domain' }
  | { kind: 'constant'; value: string };

const DATE_FORMATS = ['DD/MM/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YY'];

/** Characters of an ID-like value without spaces, dashes and dots ("9231 6952 0106" -> 12 chars). */
export function compactValue(v: string): string {
  return String(v || '').replace(/[\s\-.\/]/g, '');
}

export function parseDate(v: string): { day: string; month: string; year: string } | null {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (m) return { year: m[1], month: m[2].padStart(2, '0'), day: m[3].padStart(2, '0') };
  m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
  if (m) return { day: m[1].padStart(2, '0'), month: m[2].padStart(2, '0'), year: m[3] };
  return null;
}

function formatDate(d: { day: string; month: string; year: string }, format: string): string | null {
  const f = String(format || '').toUpperCase();
  if (!DATE_FORMATS.includes(f)) return null;
  return f.replace('YYYY', d.year).replace('YY', d.year.slice(2)).replace('MM', d.month).replace('DD', d.day);
}

/** Normalise an AI or stored relation; anything unknown or malformed becomes null. */
export function normalizeRelation(raw: any): Relation | null {
  if (!raw || typeof raw !== 'object') return { kind: 'identity' };
  const kind = String(raw.kind || 'identity');
  const int = (x: any) => (Number.isInteger(Number(x)) ? Number(x) : NaN);
  if (kind === 'identity') return { kind };
  if (kind === 'slice') {
    const start = int(raw.start), length = int(raw.length);
    return start >= 0 && length > 0 ? { kind, start, length } : null;
  }
  if (kind === 'first_n' || kind === 'last_n') {
    const n = int(raw.n);
    return n > 0 ? { kind, n } : null;
  }
  if (kind === 'date_part') return ['day', 'month', 'year'].includes(raw.part) ? { kind, part: raw.part } : null;
  if (kind === 'date') return DATE_FORMATS.includes(String(raw.format || '').toUpperCase()) ? { kind, format: String(raw.format).toUpperCase() } : null;
  if (kind === 'name_part') return ['first', 'middle', 'last'].includes(raw.part) ? { kind, part: raw.part } : null;
  if (kind === 'email_part') return ['local', 'domain'].includes(raw.part) ? { kind, part: raw.part } : null;
  if (kind === 'constant') return typeof raw.value === 'string' && raw.value ? { kind, value: raw.value.slice(0, 200) } : null;
  return null;
}

/** The value for one box, or null when the profile value does not fit the relation. */
export function applyRelation(value: string | null | undefined, rel: Relation): string | null {
  if (rel.kind === 'constant') return rel.value;
  const v = value == null ? '' : String(value).trim();
  if (!v) return null;
  switch (rel.kind) {
    case 'identity':
      return v;
    case 'slice': {
      const c = compactValue(v);
      if (rel.start + rel.length > c.length) return null;
      return c.slice(rel.start, rel.start + rel.length);
    }
    case 'first_n':
      return compactValue(v).slice(0, rel.n) || null;
    case 'last_n': {
      const c = compactValue(v);
      return c.length >= rel.n ? c.slice(c.length - rel.n) : null;
    }
    case 'date_part': {
      const d = parseDate(v);
      return d ? d[rel.part] : null;
    }
    case 'date': {
      const d = parseDate(v);
      return d ? formatDate(d, rel.format) : null;
    }
    case 'email_part': {
      const at = v.lastIndexOf('@');
      if (at <= 0 || at === v.length - 1) return null;
      return rel.part === 'local' ? v.slice(0, at) : v.slice(at + 1).toLowerCase();
    }
    case 'name_part': {
      const parts = v.split(/\s+/).filter(Boolean);
      if (rel.part === 'first') return parts[0] || null;
      if (rel.part === 'last') return parts.length > 1 ? parts[parts.length - 1] : null;
      return parts.length > 2 ? parts.slice(1, -1).join(' ') : null;
    }
  }
  return null;
}

/**
 * A short description of a value's shape for the AI, never the value: "12 digits",
 * "date", "2 words", "email", "10 letters and digits". This is how the AI can tell that
 * three 4-character boxes take one 12-digit number.
 */
export function valueShape(v: string): string {
  const s = String(v || '').trim();
  if (!s) return 'empty';
  if (parseDate(s)) return 'date';
  if (/^[^\s@]+@[^\s@]+$/.test(s)) return 'email';
  const c = compactValue(s);
  if (/^\d+$/.test(c)) return `${c.length} digits`;
  if (/^[A-Za-z0-9]+$/.test(c) && /\d/.test(c)) return `${c.length} letters and digits`;
  const words = s.split(/\s+/).filter(Boolean).length;
  return words > 1 ? `${words} words` : 'one word';
}

/** Masked form of a value for results and logs: "XXXXXXXX0106", "T***". */
export function maskValue(v: string): string {
  const s = String(v == null ? '' : v);
  if (!s) return '';
  const c = compactValue(s);
  if (/^\d{6,}$/.test(c)) return 'X'.repeat(c.length - 4) + c.slice(-4);
  if (s.length <= 2) return '*'.repeat(s.length);
  return s[0] + '*'.repeat(Math.min(6, s.length - 1));
}
