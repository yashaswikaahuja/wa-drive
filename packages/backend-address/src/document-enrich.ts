/**
 * Address step of the Aadhaar extraction (called by backend-documents).
 *
 *   1. Look for the Secure QR in the page images and decode it offline.
 *   2. Run the address engine on the QR address, or on the AI-read fields when there is no
 *      usable QR, and write the result back into the extraction suggestions.
 *
 * Every written field keeps `source: 'document'` (so the profile still treats it as coming
 * from this document) and adds `addressSource` (aadhaar_qr, reference, learned) so the
 * learning layer never counts the engine's own output as new evidence.
 * Any failure leaves the AI suggestions untouched.
 */
import type { KeyObject } from 'node:crypto';
import { looksLikeAadhaarQr } from './qr-image.js';
import { locateAndReadQr } from './qr-locate.js';
import { resolveAddress, type AddressField, type AddressInput, type Db, type QrOutcome, type ResolvedField } from './resolver.js';

const SUGGESTION_KEYS: Record<AddressField, string> = {
  address: 'address', village: 'village', post_office: 'post_office', police_station: 'police_station',
  block: 'block', sub_district: 'sub_district', district: 'district', state: 'state', pincode: 'pincode',
};

export interface EnrichOutcome {
  qr: QrOutcome;
  /** Suggestion keys the engine filled or replaced. */
  changed: string[];
}

function suggestionValue(s: any): string {
  const v = s && typeof s === 'object' ? s.value : s;
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function inputFromSuggestions(suggested: Record<string, any>): AddressInput {
  const input: AddressInput = {};
  for (const [field, key] of Object.entries(SUGGESTION_KEYS) as [AddressField, string][]) {
    const v = suggestionValue(suggested[key]) || (field === 'village' ? suggestionValue(suggested.city) : '');
    if (v && v.length <= 300) input[field] = v;
  }
  return input;
}

/** Full one-line address from QR parts, as printed on the letter: line, place, district, state - PIN. */
function fullQrAddress(fields: Partial<Record<AddressField, ResolvedField>>): string {
  const part = (k: AddressField) => fields[k]?.value?.trim() || '';
  const po = part('post_office');
  const vtc = part('village');
  const pieces = [part('address'), vtc, po && po.toLowerCase() !== vtc.toLowerCase() ? `PO ${po}` : '', part('sub_district'), part('district')];
  const tail = [part('state'), part('pincode')].filter(Boolean).join(' - ');
  return [...pieces, tail].filter(Boolean).join(', ');
}

/** Find Aadhaar QR texts across page images; stops at the first page that has one. */
export async function findAadhaarQrs(images: Buffer[], opts: { quick?: boolean } = {}): Promise<{ texts: string[]; seenUnreadable: boolean; method: string }> {
  let seenUnreadable = false;
  for (const image of images) {
    try {
      const r = await locateAndReadQr(image, looksLikeAadhaarQr, opts);
      const texts = r.texts.filter(looksLikeAadhaarQr);
      if (texts.length) return { texts, seenUnreadable: false, method: r.method };
      seenUnreadable ||= r.detectedButUnreadable;
    } catch {
      // unreadable image: try the next page
    }
  }
  return { texts: [], seenUnreadable, method: 'none' };
}

export async function enrichAadhaarSuggestion(
  db: Db,
  images: Buffer[],
  suggested: Record<string, any>,
  meta: { documentId: string; documentType?: string },
  keys?: KeyObject[],
  opts: {
    /** Not an Aadhaar document: only act when an Aadhaar QR is actually found on it. */
    requireQr?: boolean;
    /** Skip the slow tile search (used for non-Aadhaar documents). */
    quick?: boolean;
    /** QR texts already found by the caller. */
    qrTexts?: string[];
  } = {},
): Promise<EnrichOutcome> {
  const found = opts.qrTexts
    ? { texts: opts.qrTexts.filter(looksLikeAadhaarQr), seenUnreadable: false }
    : await findAadhaarQrs(images, { quick: opts.quick });
  const qrTexts = found.texts;
  if (opts.requireQr && !qrTexts.length) return { qr: { status: 'absent' }, changed: [] };

  const input = inputFromSuggestions(suggested);
  let result = null as Awaited<ReturnType<typeof resolveAddress>> | null;
  // Try each QR found; a page can hold more than one (front and back scans).
  for (const qr of qrTexts) {
    const r = await resolveAddress(db, { qr, input }, keys);
    if (r.qr.status === 'used') { result = r; break; }
    result = result ?? r;
  }
  if (opts.requireQr && result?.qr.status !== 'used') return { qr: result?.qr ?? { status: 'absent' }, changed: [] };
  if (!result || result.qr.status !== 'used') {
    const missed: QrOutcome = result?.qr ?? (found.seenUnreadable ? { status: 'failed', reason: 'qr_unreadable' } : { status: 'absent' });
    if (!Object.keys(input).length) return { qr: missed, changed: [] };
    const fallback = await resolveAddress(db, { input }, keys);
    fallback.qr = missed;
    result = fallback;
  }

  const changed: string[] = [];
  const base = { source: 'document', documentType: meta.documentType ?? 'aadhaar', documentId: meta.documentId };
  for (const [field, key] of Object.entries(SUGGESTION_KEYS) as [AddressField, string][]) {
    const f = result.fields[field];
    if (!f || !f.value) continue;
    const current = suggested[key];
    if (f.source === 'operator') {
      // The engine kept the AI value; carry over its doubts.
      if (current && typeof current === 'object' && f.needsReview) current.needsReview = true;
      continue;
    }
    const value = field === 'address' && f.source === 'aadhaar_qr' ? fullQrAddress(result.fields) : f.value;
    const previous = suggestionValue(current);
    suggested[key] = {
      ...base,
      value,
      confidence: f.confidence,
      needsReview: f.needsReview,
      addressSource: f.source,
      ...(previous && previous.toLowerCase() !== value.toLowerCase() ? { readValue: previous } : {}),
      ...(f.alternatives?.length || result.options[field]?.length
        ? { alternatives: [...new Set([...(f.alternatives ?? []), ...(result.options[field] ?? [])])].filter((a) => a !== value).slice(0, 5) }
        : {}),
    };
    changed.push(key);
  }
  // A QR with no house or street line still gives a full address from its place fields.
  if (result.qr.status === 'used' && !result.fields.address) {
    const conf = result.fields.pincode ?? result.fields.village;
    const value = fullQrAddress(result.fields);
    if (value && conf) {
      const previous = suggestionValue(suggested.address);
      suggested.address = {
        ...base, value, confidence: conf.confidence, needsReview: false, addressSource: 'aadhaar_qr',
        ...(previous && previous.toLowerCase() !== value.toLowerCase() ? { readValue: previous } : {}),
      };
      changed.push('address');
    }
  }
  return { qr: result.qr, changed };
}
