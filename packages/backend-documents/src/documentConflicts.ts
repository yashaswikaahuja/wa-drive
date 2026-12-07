/**
 * Warn when a person's documents disagree (roadmap 2.1).
 *
 * Portals reject a form when the name, father's name or date of birth does not match across
 * the candidate's documents (Aadhaar vs 10th marksheet is the classic case). deriveProfile
 * picks one winner per field and drops the losers; this module keeps every per-document value
 * and reports the fields where they differ, so the operator can check before filling.
 */
import { pool } from '@cybercontrol/backend-core';
import { DOC_TYPE_LABELS } from './doc-extract-maps.js';

export const CONFLICT_FIELDS = ['name', 'father_name', 'mother_name', 'dob'] as const;
export type ConflictField = typeof CONFLICT_FIELDS[number];

export interface ConflictSource { documentId: string; documentType: string; label: string }
export interface ConflictValue { value: string; sources: ConflictSource[] }
export interface DocumentConflict {
  field: ConflictField;
  /** differs: the values are different. order: same words in a different order. */
  kind: 'differs' | 'order';
  /** The differing names are one or two letters apart: often a reading error, check the document. */
  closeSpelling?: boolean;
  values: ConflictValue[];
}

export interface ExtractionRow { fileId: string; suggested: any }

/** Document types that are not about the person's identity, or hold other people's names. */
const SKIP_TYPES = new Set(['photo', 'signature', 'form', 'other', 'needs_type', '']);
const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'shri', 'sri', 'shree', 'smt', 'sh', 'late', 'dr']);
const OPERATOR_SOURCES = new Set(['manual', 'document_corrected', 'shared']);
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const hasDevanagari = (s: string) => /[\u0900-\u097F]/.test(s);

/** Lower-case words without punctuation, relation prefixes or honorifics. */
export function nameWords(raw: unknown): string[] {
  const s = String(raw ?? '')
    .toLowerCase()
    .replace(/\b[sdwc]\s*\/\s*o\b\.?/g, ' ')
    .replace(/[^a-z\u0900-\u097F]+/g, ' ')
    .trim();
  if (!s) return [];
  return s.split(/\s+/).filter((w) => w && !HONORIFICS.has(w));
}

/** Day-first date (DD/MM/YYYY, D-M-YYYY, DD.MM.YYYY, 01 Feb 2003, February 1, 2003) or ISO → YYYY-MM-DD. */
export function normalizeDob(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1');
  if (!s) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const valid = (y: number, m: number, d: number) => {
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return d <= last ? `${y}-${pad(m)}-${pad(d)}` : null;
  };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})$/);
  if (m) return valid(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[\s\-]+([a-z]{3,9})[\s\-,]+(\d{4})$/);
  if (m && MONTHS[m[2].slice(0, 3)]) return valid(+m[3], MONTHS[m[2].slice(0, 3)], +m[1]);
  m = s.match(/^([a-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m && MONTHS[m[1].slice(0, 3)]) return valid(+m[3], MONTHS[m[1].slice(0, 3)], +m[2]);
  return null;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function valueOf(entry: any): string {
  if (entry == null) return '';
  const v = typeof entry === 'object' && 'value' in entry ? entry.value : entry;
  return v == null || typeof v === 'object' ? '' : String(v).trim();
}

function docTypeOf(suggested: any, entry: any): string {
  const top = suggested?.document_type;
  const t = entry?.documentType ?? (top && typeof top === 'object' ? top.value : top);
  return String(t || '').trim();
}

interface Candidate { field: ConflictField; value: string; key: string; script: 'latin' | 'devanagari'; source: ConflictSource }

function candidate(field: ConflictField, value: string, source: ConflictSource): Candidate | null {
  if (field === 'dob') {
    const iso = normalizeDob(value);
    return iso ? { field, value, key: iso, script: 'latin', source } : null;
  }
  const words = nameWords(value);
  if (!words.length) return null;
  return { field, value, key: words.join(' '), script: hasDevanagari(value) ? 'devanagari' : 'latin', source };
}

/**
 * Compare a person's per-document values (and operator-saved values) field by field.
 * Pure: give it the extraction_cache rows for one person.
 */
export function findDocumentConflicts(rows: ExtractionRow[], overrides: Record<string, any> = {}): DocumentConflict[] {
  const byField = new Map<ConflictField, Candidate[]>();
  const push = (c: Candidate | null) => {
    if (!c) return;
    const list = byField.get(c.field) || [];
    list.push(c);
    byField.set(c.field, list);
  };
  for (const row of rows || []) {
    const sugg = row?.suggested;
    if (!sugg || typeof sugg !== 'object') continue;
    for (const field of CONFLICT_FIELDS) {
      const entry = sugg[field];
      const value = valueOf(entry);
      if (!value) continue;
      const documentType = docTypeOf(sugg, entry);
      if (SKIP_TYPES.has(documentType)) continue;
      const documentId = String(entry?.documentId || row.fileId || '');
      push(candidate(field, value, { documentId, documentType, label: DOC_TYPE_LABELS[documentType] || documentType }));
    }
  }
  for (const field of CONFLICT_FIELDS) {
    const ov = overrides?.[field];
    if (!ov || typeof ov !== 'object' || !OPERATOR_SOURCES.has(String(ov.source || ''))) continue;
    const value = valueOf(ov);
    if (value) push(candidate(field, value, { documentId: '', documentType: 'operator', label: 'Saved by operator' }));
  }

  const out: DocumentConflict[] = [];
  for (const field of CONFLICT_FIELDS) {
    const all = byField.get(field) || [];
    // Hindi and English spellings of one name cannot be compared letter by letter.
    for (const script of ['latin', 'devanagari'] as const) {
      const cands = all.filter((c) => c.script === script);
      const groups = new Map<string, ConflictValue>();
      for (const c of cands) {
        const g = groups.get(c.key) || { value: c.value, sources: [] };
        if (!g.sources.some((s) => s.documentId === c.source.documentId && s.documentType === c.source.documentType)) {
          g.sources.push(c.source);
        }
        groups.set(c.key, g);
      }
      if (groups.size < 2) continue;
      const keys = [...groups.keys()];
      const sortedWords = new Set(keys.map((k) => k.split(' ').sort().join(' ')));
      const kind: DocumentConflict['kind'] = field !== 'dob' && sortedWords.size === 1 ? 'order' : 'differs';
      const conflict: DocumentConflict = { field, kind, values: [...groups.values()] };
      if (kind === 'differs' && field !== 'dob') {
        const flat = keys.map((k) => k.replace(/\s+/g, ''));
        conflict.closeSpelling = flat.every((a, i) => flat.every((b, j) => i === j || levenshtein(a, b) <= 2));
      }
      out.push(conflict);
    }
  }
  return out;
}

/**
 * Load one person's extraction rows and compare them. Files are the person's by
 * drive_files.person_id; rows not yet filed to anyone fall back to (phone, person_key).
 */
export async function loadDocumentConflicts(
  workspaceId: string,
  personId: string,
  phone: string,
  personKey: string,
  overrides: Record<string, any> = {},
): Promise<DocumentConflict[]> {
  const { rows } = await pool.query(
    `SELECT e.file_id AS "fileId", e.suggested
       FROM extraction_cache e
       LEFT JOIN drive_files d ON d.id = e.file_id AND d.workspace_id = e.workspace_id
      WHERE e.workspace_id = $1
        AND (d.person_id = $2
             OR (d.person_id IS NULL AND d.person_source IS DISTINCT FROM 'operator'
                 AND e.phone = $3 AND e.person_key = $4))`,
    [workspaceId, personId, phone, personKey],
  );
  return findDocumentConflicts(rows, overrides);
}

/**
 * How many of this person's uploads are still being extracted (extraction_jobs pending or
 * processing, created in the last hour). The page keeps re-checking conflicts while this is
 * above 0. 0 when the table is absent.
 */
export async function countPendingExtractions(workspaceId: string, personId: string): Promise<number> {
  try {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n
         FROM extraction_jobs j
         JOIN drive_files d ON d.id = j.file_id AND d.workspace_id = j.workspace_id
        WHERE j.workspace_id = $1 AND d.person_id = $2
          AND j.status IN ('pending', 'processing')
          AND j.created_at > now() - interval '1 hour'`,
      [workspaceId, personId],
    );
    return Number(rows[0]?.n) || 0;
  } catch {
    return 0;
  }
}
