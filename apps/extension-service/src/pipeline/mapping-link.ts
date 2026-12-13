/**
 * Link a pipeline run to the form's entry in the shared form_mappings document (#466 S38).
 *
 * The pipeline keys a form by host + path + top heading, the in-page fill by `s_<hash>` of the
 * labels. Without a link every run created another entry for the same form (three for the
 * Bihar residence certificate), and owner-set rows were never applied. A run now uses the
 * entry the extension names (`semanticFormKey`) or, failing that, the entry on the same host
 * that shares the most labels with the page, and matches each box to a row by selector, then
 * by label.
 */
import type { PageField } from './planner.js';

export function normLabel(s: any): string {
  return String(s || '').toLowerCase().replace(/[*:]/g, ' ').replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();
}

const TRUSTED = new Set(['manual', 'confirmed']);

function rowsOf(entry: any): Array<[string, any]> {
  return Object.entries(entry || {}).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object') as Array<[string, any]>;
}

function hostOf(entry: any): string {
  return String((entry && entry._meta && entry._meta.hostname) || '').toLowerCase();
}

/**
 * The entry this page belongs to, or null. `preferKey` (the extension's semanticFormKey) wins when
 * it exists on the same host. Otherwise the same-host entry with the most shared labels, when it
 * shares at least 3 and at least half of the page's labels. Ties go to the entry with more
 * owner-set rows, then to one the in-page fill wrote, then to the larger one.
 */
export function pickMappingEntry(all: Record<string, any>, hostname: string, fields: Array<Pick<PageField, 'label'>>, preferKey?: string | null): { key: string; entry: any } | null {
  const host = String(hostname || '').toLowerCase().replace(/:\d+$/, '');
  if (!host || !all || typeof all !== 'object') return null;
  if (preferKey && all[preferKey] && hostOf(all[preferKey]) === host) return { key: preferKey, entry: all[preferKey] };
  const pageLabels = new Set(fields.map((f) => normLabel(f.label)).filter((l) => l.length > 1));
  if (!pageLabels.size) return null;
  let best: { key: string; entry: any; shared: number; trusted: number; legacy: number; size: number } | null = null;
  for (const [key, entry] of Object.entries(all)) {
    if (hostOf(entry) !== host) continue;
    const rows = rowsOf(entry);
    const labels = new Set(rows.map(([, r]) => normLabel(r.label)).filter(Boolean));
    let shared = 0;
    for (const l of pageLabels) if (labels.has(l)) shared++;
    if (shared < 3 || shared < pageLabels.size / 2) continue;
    const cand = {
      key, entry, shared,
      trusted: rows.filter(([, r]) => r.profileKey && TRUSTED.has(String(r.source || ''))).length,
      legacy: entry && entry._meta && entry._meta.recordedBy === 'pipeline' ? 0 : 1,
      size: rows.length,
    };
    if (!best || beats(cand, best)) best = cand;
  }
  return best ? { key: best.key, entry: best.entry } : null;
}

function beats(a: { trusted: number; legacy: number; shared: number; size: number }, b: { trusted: number; legacy: number; shared: number; size: number }) {
  if (a.trusted !== b.trusted) return a.trusted > b.trusted;
  if (a.legacy !== b.legacy) return a.legacy > b.legacy;
  if (a.shared !== b.shared) return a.shared > b.shared;
  return a.size > b.size;
}

/** The row for one box: same selector, else the same label (only when one row has it), else its field key. */
export function rowFor(entry: any, f: Pick<PageField, 'selector' | 'label' | 'fieldKey'>): [string, any] | null {
  const rows = rowsOf(entry);
  const bySel = rows.find(([, r]) => r.selector && String(r.selector) === f.selector);
  if (bySel) return bySel;
  const want = normLabel(f.label);
  if (want) {
    const same = rows.filter(([, r]) => normLabel(r.label) === want);
    if (same.length === 1) return same[0];
  }
  const byKey = rows.find(([k]) => k === f.fieldKey);
  return byKey || null;
}

export function isOwnerRow(row: any): boolean {
  return !!(row && row.profileKey && TRUSTED.has(String(row.source || '')));
}
