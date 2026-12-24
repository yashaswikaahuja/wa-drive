/** Shapes of the customer routes (packages/backend-customers) and the drive file list. */

export interface Person {
  id: string;
  name: string;
  displayLabel?: string;
  /** Some older rows and test fixtures send snake_case. */
  display_label?: string;
  relationship?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** All people who share one contact phone (`profiles.primary_contact_phone`). */
export interface Household {
  phone: string;
  person_count?: string;
  persons: Person[];
}

export interface PersonDetail extends Person {
  phone?: string;
  /** Field key -> plain value, or { value, source, confidence, documentId, documentType, needsReview }. */
  data: Record<string, any>;
}

export interface DriveFile {
  id: string;
  fileName: string;
  fileUrl?: string;
  customerId: string;
  customerName?: string;
  timestamp: string;
  mimeType?: string | null;
  driveFileId?: string | null;
  personId?: string | null;
  tag?: string | null;
}

export interface FormReadiness {
  id: string;
  short_name: string;
  percent: number;
  missing: string[];
  url?: string;
}

export const RELATIONSHIPS = [
  { value: 'self', label: 'Self' },
  { value: 'spouse', label: 'Spouse' },
  { value: 'parent', label: 'Parent' },
  { value: 'child', label: 'Child' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'other', label: 'Other' },
] as const;

/** A name the server may send as text, as `{ value }` (older imports), or as the literal text
 *  "[object Object]" that an old bug stored as the label. */
export function nameText(v: unknown): string {
  const s = typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as any).value === 'string' ? (v as any).value : '';
  const t = s.trim();
  return t === '[object Object]' ? '' : t;
}

export function personLabel(p: Pick<Person, 'name' | 'displayLabel' | 'display_label'> | null | undefined): string {
  return nameText(p?.displayLabel) || nameText(p?.display_label) || nameText(p?.name) || 'Unnamed';
}

export function relationshipLabel(r?: string): string {
  return RELATIONSHIPS.find((x) => x.value === r)?.label || (r ? r[0].toUpperCase() + r.slice(1) : 'Self');
}

export function initialOf(name: string): string {
  return (name.trim()[0] || '?').toUpperCase();
}

/** Server message when there is one, else the fallback. Never the raw axios text. */
export function errorText(e: any, fallback: string): string {
  const m = e?.response?.data?.error;
  return typeof m === 'string' && m.trim() ? m : fallback;
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", then a date. */
export function ago(iso?: string): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
