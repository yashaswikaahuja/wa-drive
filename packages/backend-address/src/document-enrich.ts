/**
 * Address step of the Aadhaar extraction (called by backend-documents).
 *
 *   1. scanAadhaarQr: find the Secure QR in the page images and check it offline. The caller
 *      runs this before the AI, so a usable QR means the AI is not asked for the address.
 *   2. enrichAadhaarSuggestion: run the address engine on the QR address, or on the AI-read
 *      fields when there is no usable QR, and write the result into the suggestions.
 *
 * Only the address comes from the QR. Name, date of birth, gender and the Aadhaar number
 * stay with the AI reading of the card.
 * Every written field keeps `source: 'document'` (so the profile still treats it as coming
 * from this document) and adds `addressSource` (aadhaar_qr, reference, learned) so the
 * learning layer never counts the engine's own output as new evidence.
 * Any failure leaves the AI suggestions untouched.
 */
import type { KeyObject } from 'node:crypto';
import { looksLikeAadhaarQr } from './qr-image.js';
import { locateAndReadQr } from './qr-locate.js';
import { checkAadhaarQr, resolveAddress, type AddressField, type AddressInput, type Db, type Place, type QrOutcome, type ResolvedField } from './resolver.js';

const SUGGESTION_KEYS: Record<AddressField, string> = {
  address: 'address', village: 'village', post_office: 'post_office', police_station: 'police_station',
  block: 'block', sub_district: 'sub_district', district: 'district', state: 'state', pincode: 'pincode',
};

export interface EnrichOutcome {
  qr: QrOutcome;
  /** Suggestion keys the engine filled or replaced. */
  changed: string[];
  /** What the village part turned out to be (LGD village, colony/society, or unconfirmed). */
  place: Place | null;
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

export interface QrScan {
  /** Aadhaar QR texts found, usable ones first. */
  texts: string[];
  /** Best outcome: used when one decodes with a good or no signature. */
  qr: QrOutcome;
  method: string;
}

/**
 * Find the Aadhaar QR in the page images and check it offline, before any AI call.
 * Keeps searching later pages while the QRs found so far are unreadable or badly signed.
 */
export async function scanAadhaarQr(images: Buffer[], keys?: KeyObject[], opts: { quick?: boolean } = {}): Promise<QrScan> {
  const texts: string[] = [];
  let seenUnreadable = false;
  let firstMiss: QrOutcome | null = null;
  let method = 'none';
  for (const image of images) {
    let found: string[] = [];
    try {
      const r = await locateAndReadQr(image, looksLikeAadhaarQr, opts);
      found = r.texts.filter(looksLikeAadhaarQr);
      seenUnreadable ||= r.detectedButUnreadable;
      if (found.length) method = r.method;
    } catch {
      continue; // unreadable image: try the next page
    }
    for (const text of found) {
      if (texts.includes(text)) continue;
      const outcome = checkAadhaarQr(text, keys);
      if (outcome.status === 'used') return { texts: [text, ...texts], qr: outcome, method };
      texts.push(text);
      firstMiss ??= outcome;
    }
  }
  const qr = firstMiss ?? (seenUnreadable ? { status: 'failed' as const, reason: 'qr_unreadable' } : { status: 'absent' as const });
  return { texts, qr, method: texts.length ? method : 'none' };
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
    /** Result of scanAadhaarQr already run by the caller (no second search). */
    scan?: QrScan;
  } = {},
): Promise<EnrichOutcome> {
  const scan = opts.scan ?? await scanAadhaarQr(images, keys, { quick: opts.quick });
  const qrTexts = scan.texts;
  if (opts.requireQr && !qrTexts.length) return { qr: { status: 'absent' }, changed: [], place: null };

  const input = inputFromSuggestions(suggested);
  let result = null as Awaited<ReturnType<typeof resolveAddress>> | null;
  // Try each QR found; a page can hold more than one (front and back scans).
  for (const qr of qrTexts) {
    const r = await resolveAddress(db, { qr, input }, keys);
    if (r.qr.status === 'used') { result = r; break; }
    result = result ?? r;
  }
  if (opts.requireQr && result?.qr.status !== 'used') return { qr: result?.qr ?? { status: 'absent' }, changed: [], place: null };
  if (!result || result.qr.status !== 'used') {
    const missed: QrOutcome = result?.qr ?? scan.qr;
    if (!Object.keys(input).length) return { qr: missed, changed: [], place: null };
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
  if (result.place && suggested.village && typeof suggested.village === 'object') {
    suggested.village.placeKind = result.place.kind;
    if (result.place.village) suggested.village.lgdVillage = result.place.village;
  }
  return { qr: result.qr, changed, place: result.place };
}
