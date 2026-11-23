/**
 * Layered address resolution.
 *
 *   Layer 0  Aadhaar Secure QR, when the caller has the scanned number. Signed UIDAI data
 *            wins over anything typed. A QR that fails to decode, or whose signature does
 *            not verify, is ignored and the request falls through to the engine.
 *   Layer 1+2 Official reference data (India Post pincodes, LGD villages) matched with
 *            sound-alike keys and pg_trgm similarity. Fills district, state, sub-district
 *            and block, and corrects spellings to the official form.
 *   Layer 3  Learned facts for what the official data lacks: police station per village,
 *            and post office or block where the reference data has no answer.
 *
 * Every returned field carries its source and a confidence, and `needsReview` tells the
 * UI when the operator must look before the value is used.
 */
import type { KeyObject } from 'node:crypto';
import { AadhaarQrError, decodeAadhaarSecureQr, decodeLegacyXmlQr, isLegacyXmlQr, type AadhaarQrAddress, type SignatureStatus } from './aadhaar-qr.js';
import { keySimilarity, normalizePincode, placeKey, postOfficeDisplay, postOfficeKey } from './normalize.js';

export const ADDRESS_FIELDS = [
  'address', 'village', 'post_office', 'police_station', 'block',
  'sub_district', 'district', 'state', 'pincode',
] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];
export type AddressInput = Partial<Record<AddressField, string>>;

export type FieldSource = 'aadhaar_qr' | 'operator' | 'reference' | 'learned';

export interface ResolvedField {
  value: string;
  source: FieldSource;
  confidence: number;
  needsReview: boolean;
  /** Other plausible values, best first. */
  alternatives?: string[];
  /** Learned facts disagree about this value. */
  conflict?: boolean;
}

export interface QrOutcome {
  status: 'absent' | 'used' | 'failed' | 'rejected';
  signature?: SignatureStatus;
  version?: string;
  reason?: string;
}

export interface VillageMatch {
  code: number;
  name: string;
  subDistrict: string | null;
  block: string | null;
  district: string;
  state: string;
}

/**
 * What the village part of the address turned out to be.
 *   village      an LGD village in the resolved district (name is the LGD spelling)
 *   hamlet       a hamlet or local name linked to an LGD village (geo_village_aliases);
 *                name is the hamlet, village the LGD village it belongs to
 *   locality     a colony, society, ward, tola or similar; it stays in the address line
 *   unconfirmed  no LGD match (a town, a spelling LGD does not know, or no LGD data)
 */
export interface Place {
  kind: 'village' | 'hamlet' | 'locality' | 'unconfirmed';
  name: string;
  confirmedBy: 'lgd' | null;
  /** LGD village a hamlet belongs to. */
  village?: string;
}

export interface ResolveResult {
  fields: Partial<Record<AddressField, ResolvedField>>;
  qr: QrOutcome;
  village: VillageMatch | null;
  place: Place | null;
  /** Choices for the operator when no single value is safe to fill. */
  options: Partial<Record<AddressField, string[]>>;
  /** Key under which learned facts for this place are stored. */
  scopeKey: string | null;
}

export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export const LEARNED_KINDS = ['police_station', 'post_office', 'block'] as const;
export type LearnedKind = (typeof LEARNED_KINDS)[number];

const round = (n: number) => Math.round(n * 100) / 100;
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

function qrFields(address: AadhaarQrAddress, signature: SignatureStatus): Partial<Record<AddressField, ResolvedField>> {
  const confidence = signature === 'valid' ? 0.99 : signature === 'unsigned' ? 0.88 : 0.9;
  const field = (value: string): ResolvedField | undefined => (value
    ? { value, source: 'aadhaar_qr', confidence, needsReview: false }
    : undefined);
  const line = [address.house, address.street, address.landmark, address.location].map(clean).filter(Boolean).join(', ');
  const out: Partial<Record<AddressField, ResolvedField>> = {
    address: field(line),
    village: field(clean(address.vtc)),
    post_office: field(clean(address.post_office)),
    sub_district: field(clean(address.sub_district)),
    district: field(clean(address.district)),
    state: field(clean(address.state)),
    pincode: field(normalizePincode(address.pincode) ?? ''),
  };
  for (const k of Object.keys(out) as AddressField[]) if (!out[k]) delete out[k];
  return out;
}

function layerZero(qr: string | undefined, keys: KeyObject[] | undefined): { outcome: QrOutcome; fields: Partial<Record<AddressField, ResolvedField>>; address?: AadhaarQrAddress } {
  if (!qr || !qr.trim()) return { outcome: { status: 'absent' }, fields: {} };
  if (isLegacyXmlQr(qr)) {
    // Old cards carry the address as plain XML with no signature: usable, but less certain.
    try {
      const decoded = decodeLegacyXmlQr(qr);
      return {
        outcome: { status: 'used', signature: 'unsigned', version: decoded.version },
        fields: qrFields(decoded.address, decoded.signature),
        address: decoded.address,
      };
    } catch (e) {
      return { outcome: { status: 'failed', reason: e instanceof AadhaarQrError ? e.code : 'legacy_xml_qr' }, fields: {} };
    }
  }
  try {
    const decoded = decodeAadhaarSecureQr(qr, keys);
    if (decoded.signature === 'invalid') {
      return { outcome: { status: 'rejected', signature: 'invalid', version: decoded.version, reason: 'signature_invalid' }, fields: {} };
    }
    return {
      outcome: { status: 'used', signature: decoded.signature, version: decoded.version },
      fields: qrFields(decoded.address, decoded.signature),
      address: decoded.address,
    };
  } catch (e) {
    return { outcome: { status: 'failed', reason: e instanceof AadhaarQrError ? e.code : 'decode_error' }, fields: {} };
  }
}

/** Decode and check one QR text without touching the database. */
export function checkAadhaarQr(qr: string, keys?: KeyObject[]): QrOutcome {
  return layerZero(qr, keys).outcome;
}

function addAlternative(field: ResolvedField, value: string) {
  if (!value || placeKey(value) === placeKey(field.value)) return;
  field.alternatives = [...new Set([...(field.alternatives ?? []), value])];
}

interface Office { office_name: string; office_key: string; district_name: string; district_key: string; state_name: string; state_key: string }
export interface District { district_code: number; district_name: string; district_key: string; state_name: string; sim: number }

/** Replace an operator value with the official spelling when the match is close. */
function adopt(fields: ResolveResult['fields'], key: AddressField, official: string, sim: number) {
  const current = fields[key];
  if (!current) {
    fields[key] = { value: official, source: 'reference', confidence: round(0.6 + 0.35 * sim), needsReview: sim < 0.8 };
    return;
  }
  if (current.source === 'aadhaar_qr') return;
  if (sim >= 0.8) {
    const typed = current.value;
    fields[key] = { value: official, source: 'reference', confidence: round(Math.max(current.confidence, 0.6 + 0.35 * sim)), needsReview: false };
    if (sim < 1) addAlternative(fields[key]!, typed);
  } else {
    current.needsReview = true;
    addAlternative(current, official);
  }
}

async function postOfficesFor(db: Db, pincode: string): Promise<Office[]> {
  const { rows } = await db.query(
    `SELECT office_name, office_key, district_name, district_key, state_name, state_key
       FROM geo_post_offices WHERE pincode = $1 ORDER BY office_name`,
    [pincode],
  );
  return rows;
}

export async function matchDistricts(db: Db, districtKey: string, stateKey: string | null): Promise<District[]> {
  const { rows } = await db.query(
    `SELECT district_code, district_name, district_key, state_name, similarity(district_key, $1) AS sim
       FROM geo_districts
      WHERE ($2::text IS NULL OR similarity(state_key, $2) >= 0.5)
      ORDER BY sim DESC
      LIMIT 3`,
    [districtKey, stateKey],
  );
  return rows.map((r: any) => ({ ...r, sim: Number(r.sim) })).filter((r: District) => r.sim >= 0.5);
}

/** Pincode check, district and state from India Post, LGD district code. */
async function layerReference(db: Db, out: ResolveResult): Promise<{ districtCodes: number[]; offices: Office[]; pinConflict: boolean }> {
  const f = out.fields;
  let offices: Office[] = [];
  let pinConflict = false;

  if (f.pincode) {
    const pin = normalizePincode(f.pincode.value);
    if (!pin) {
      f.pincode.needsReview = true;
      f.pincode.confidence = Math.min(f.pincode.confidence, 0.3);
    } else {
      f.pincode.value = pin;
      offices = await postOfficesFor(db, pin);
      if (!offices.length && f.pincode.source !== 'aadhaar_qr') {
        f.pincode.needsReview = true;
        f.pincode.confidence = Math.min(f.pincode.confidence, 0.4);
      } else if (offices.length && f.pincode.source === 'operator') {
        f.pincode.confidence = Math.max(f.pincode.confidence, 0.95);
      }
    }
  }

  if (offices.length) {
    const districts = [...new Map(offices.map((o) => [o.district_key, o])).values()];
    const states = [...new Map(offices.map((o) => [o.state_key, o])).values()];
    if (!f.state) {
      f.state = { value: states[0].state_name, source: 'reference', confidence: states.length === 1 ? 0.95 : 0.7, needsReview: states.length > 1 };
    } else {
      const best = Math.max(...states.map((s) => keySimilarity(placeKey(f.state!.value), s.state_key)));
      if (best < 0.5) { pinConflict = true; f.state.needsReview = true; f.pincode!.needsReview = true; states.forEach((s) => addAlternative(f.state!, s.state_name)); }
    }
    if (!f.district) {
      f.district = { value: districts[0].district_name, source: 'reference', confidence: districts.length === 1 ? 0.95 : 0.7, needsReview: districts.length > 1 };
      if (districts.length > 1) out.options.district = districts.map((d) => d.district_name);
    } else {
      const typedKey = placeKey(f.district.value);
      const best = Math.max(...districts.map((d) => keySimilarity(typedKey, d.district_key)));
      if (best < 0.5) {
        pinConflict = true;
        f.district.needsReview = true;
        f.pincode!.needsReview = true;
        districts.forEach((d) => addAlternative(f.district!, d.district_name));
      }
    }
  }

  let districtCodes: number[] = [];
  if (f.district) {
    const matches = await matchDistricts(db, placeKey(f.district.value), f.state ? placeKey(f.state.value) : null);
    if (matches.length) {
      const top = matches[0];
      districtCodes = matches.filter((m) => m.sim >= top.sim - 0.05).map((m) => m.district_code);
      if (districtCodes.length === 1) adopt(f, 'district', top.district_name, top.sim);
      if (districtCodes.length === 1) {
        adopt(f, 'state', top.state_name, f.state ? keySimilarity(placeKey(f.state.value), placeKey(top.state_name)) : 0.9);
      }
    }
  }
  return { districtCodes, offices, pinConflict };
}

/** A village name counts as confirmed by LGD only at this similarity or above. */
export const VILLAGE_CONFIRM_SIMILARITY = 0.8;

/** Never a village name: house numbers, wards, colonies, societies, streets. */
const NOT_A_VILLAGE = /\d|\b(ward|sector|colony|society|soc|apartments?|apt|flats?|residency|enclave|complex|heights|towers?|housing|cooperative|layout|phase|plot|house|lane|gali|road|rd|street|marg|near|opp|behind|chowk|market|bazaa?r)\b/i;
/** Locality words that also occur in real village names; LGD decides. */
const LOCALITY_WORD = /\b(tola|tole|mohalla|muhalla|nagar|vihar|puram|park|basti|para|pada|block|extension)\b/i;
const looksLikeLocality = (name: string) => NOT_A_VILLAGE.test(name) || LOCALITY_WORD.test(name);

export interface VillageRow {
  village_code: number; village_name: string; subdistrict_name: string | null; block_name: string | null;
  district_name: string; state_name: string; sim: number;
  /** Set when the match is a hamlet or local name of this LGD village (geo_village_aliases). */
  alias_name?: string | null;
  /** Derived map point (migration 023, src/coordinates.ts); selected by village search only. */
  place_lat?: number | null; place_lng?: number | null; place_coord?: string | null;
}

const isMissingTable = (e: any) => e?.code === '42P01';

/**
 * Hamlets and local names that match `key`, as their LGD village. Empty when migration 022
 * (geo_village_aliases) is not applied yet, so the resolver keeps working without it.
 */
export async function aliasRows(db: Db, key: string, where: string, params: unknown[], limit: number): Promise<VillageRow[]> {
  try {
    const { rows } = await db.query(
      `SELECT v.village_code, v.village_name, v.subdistrict_name, v.block_name, v.district_name, v.state_name,
              v.place_lat, v.place_lng, v.place_coord, a.alias_name, similarity(a.alias_key, $1) AS sim
         FROM geo_village_aliases a JOIN geo_villages v ON v.village_code = a.village_code
        WHERE (a.alias_key % $1 OR a.alias_key LIKE $1 || '%') ${where}
        ORDER BY sim DESC, a.alias_name
        LIMIT ${limit}`,
      [key, ...params],
    );
    return rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

/** One row per LGD village, the better-matching name winning, best first. */
export function mergeVillageRows(rows: VillageRow[], limit: number): VillageRow[] {
  const best = new Map<number, VillageRow>();
  for (const r of rows) {
    const seen = best.get(r.village_code);
    if (!seen || r.sim > seen.sim) best.set(r.village_code, r);
  }
  return [...best.values()].sort((a, b) => b.sim - a.sim || a.village_name.localeCompare(b.village_name)).slice(0, limit);
}

/** LGD villages (and their hamlets) in the district that look like `name`, narrowed by sub-district and block. */
async function lookupVillage(db: Db, name: string, districtCodes: number[], f: ResolveResult['fields']): Promise<{ candidates: VillageRow[]; tied: VillageRow[] }> {
  const key = placeKey(name);
  if (!key || !districtCodes.length) return { candidates: [], tied: [] };
  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE district_code = ANY($2::int[]) AND village_key % $1
      ORDER BY sim DESC, village_name
      LIMIT 8`,
    [key, districtCodes],
  );
  const hamlets = await aliasRows(db, key, 'AND v.district_code = ANY($2::int[]) AND a.alias_key % $1', [districtCodes], 4);
  const candidates = mergeVillageRows([...rows.map((r: any) => ({ ...r, sim: Number(r.sim) })), ...hamlets], 8);
  if (!candidates.length) return { candidates, tied: [] };
  const topSim = candidates[0].sim;
  let tied = candidates.filter((c) => c.sim >= topSim - 0.02);
  // Same village name twice in one district is common. Narrow with sub-district or block.
  for (const narrow of ['sub_district', 'block'] as const) {
    if (tied.length <= 1 || !f[narrow]) continue;
    const want = placeKey(f[narrow]!.value);
    const column = narrow === 'sub_district' ? 'subdistrict_name' : 'block_name';
    const hit = tied.filter((c) => c[column] && keySimilarity(want, placeKey(c[column]!)) >= 0.6);
    if (hit.length) tied = hit;
  }
  return { candidates, tied };
}

const villageLabel = (c: VillageRow) => [c.alias_name ? ` ()` : c.village_name, c.subdistrict_name].filter(Boolean).join(', ');
/** Name to show as the village: the hamlet when that is what matched (it is what the card or operator said). */
const villageName = (c: VillageRow) => c.alias_name || c.village_name;

/** The one LGD village the lookup settles on, or null when it is not certain. */
function confirmedVillage(m: { candidates: VillageRow[]; tied: VillageRow[] }): VillageRow | null {
  if (m.tied.length !== 1 || m.tied[0].sim < VILLAGE_CONFIRM_SIMILARITY) return null;
  const best = m.tied[0];
  const runnerUp = m.candidates.find((c) => c.village_code !== best.village_code);
  // A close rival with another name (Rampur / Rampura) is not a confirmation either.
  if (runnerUp && best.sim - runnerUp.sim < 0.1 && placeKey(runnerUp.village_name) !== placeKey(best.village_name)) return null;
  return best;
}

function setVillageMatch(out: ResolveResult, best: VillageRow) {
  const f = out.fields;
  out.village = {
    code: best.village_code,
    name: best.village_name,
    subDistrict: best.subdistrict_name ?? null,
    block: best.block_name ?? null,
    district: best.district_name,
    state: best.state_name,
  };
  out.place = best.alias_name
    ? { kind: 'hamlet', name: best.alias_name, confirmedBy: 'lgd', village: best.village_name }
    : { kind: 'village', name: best.village_name, confirmedBy: 'lgd' };
  if (best.subdistrict_name) adopt(f, 'sub_district', best.subdistrict_name, f.sub_district ? keySimilarity(placeKey(f.sub_district.value), placeKey(best.subdistrict_name)) : 0.9);
  if (best.block_name) adopt(f, 'block', best.block_name, f.block ? keySimilarity(placeKey(f.block.value), placeKey(best.block_name)) : 0.9);
}

/**
 * QR address: the village must be an LGD village of the district.
 *
 * UIDAI often stores the village as "location" and the post-office or block town as "vtc"
 * (location "charwara", vtc "Atri", PO "Atri", sub-district "Atri"), so both are checked,
 * location first when vtc is that town. A colony, society or ward is never taken as the
 * village; it stays in the address line. When nothing matches, the QR value is kept but
 * marked for review, with LGD near-matches offered and never applied.
 */
async function confirmQrVillage(db: Db, out: ResolveResult, address: AadhaarQrAddress, districtCodes: number[]) {
  const f = out.fields;
  const location = clean(address.location);
  const vtc = clean(address.vtc);
  const vtcKey = placeKey(vtc);
  const vtcIsTown = !vtcKey || vtcKey === placeKey(clean(address.post_office)) || vtcKey === placeKey(clean(address.sub_district));
  const locationCandidate = placeKey(location) && placeKey(location) !== vtcKey && !NOT_A_VILLAGE.test(location) ? location : '';
  // vtc is only the post-office or block town and the location names a place: the village is
  // the location, so the town is not tried as the village. A tola or mohalla location is part
  // of the vtc village, so the vtc is tried after it.
  const order = (vtcIsTown
    ? [locationCandidate, locationCandidate && !LOCALITY_WORD.test(locationCandidate) ? '' : vtc]
    : [vtc, locationCandidate]).filter(Boolean);

  const near = new Map<number, VillageRow>();
  for (const name of order) {
    const m = await lookupVillage(db, name, districtCodes, f);
    const best = confirmedVillage(m);
    if (!best) {
      for (const c of m.candidates) if (c.sim >= 0.6 && !near.has(c.village_code)) near.set(c.village_code, c);
      continue;
    }
    const previous = f.village;
    const official = villageName(best);
    f.village = { value: official, source: 'aadhaar_qr', confidence: previous?.confidence ?? f.pincode?.confidence ?? 0.9, needsReview: false };
    for (const alt of previous?.alternatives ?? []) addAlternative(f.village, alt);
    if (name.toLowerCase() !== official.toLowerCase()) addAlternative(f.village, name);
    if (name === location) {
      // The location is the village: do not repeat it in the address line.
      const line = [address.house, address.street, address.landmark].map(clean).filter(Boolean).join(', ');
      if (line && f.address) f.address.value = line;
      else if (!line && f.address?.source === 'aadhaar_qr') delete f.address;
    }
    setVillageMatch(out, best);
    return;
  }

  const locality = location && placeKey(location) !== vtcKey && looksLikeLocality(location) ? location : '';
  if (!locality && locationCandidate && vtcIsTown) {
    // vtc is only the post-office or block town, so the location is the better village
    // name (often a hamlet LGD lists under a revenue village). Kept, but not confirmed.
    const town = f.village?.value;
    f.village = { value: location, source: 'aadhaar_qr', confidence: f.village?.confidence ?? f.pincode?.confidence ?? 0.9, needsReview: true };
    if (town) addAlternative(f.village, town);
    const line = [address.house, address.street, address.landmark].map(clean).filter(Boolean).join(', ');
    if (line && f.address) f.address.value = line;
    else if (!line && f.address?.source === 'aadhaar_qr') delete f.address;
  }
  out.place = locality
    ? { kind: 'locality', name: locality, confirmedBy: null }
    : { kind: 'unconfirmed', name: f.village?.value ?? location, confirmedBy: null };
  if (f.village) {
    f.village.needsReview = true;
    f.village.confidence = Math.min(f.village.confidence, 0.7);
  }
  if (near.size) out.options.village = [...near.values()].sort((a, b) => b.sim - a.sim).slice(0, 5).map(villageLabel);
}

/** Typed or AI-read village: adopt the LGD spelling only when LGD confirms it. */
async function layerVillage(db: Db, out: ResolveResult, districtCodes: number[]) {
  const f = out.fields;
  if (!f.village) return;
  const typed = f.village.value;
  const m = await lookupVillage(db, typed, districtCodes, f);
  const best = confirmedVillage(m);
  if (!best) {
    f.village.needsReview = true;
    if (m.candidates.length) out.options.village = (m.tied.length > 1 ? m.tied : m.candidates.slice(0, 5)).map(villageLabel);
    out.place = { kind: looksLikeLocality(typed) ? 'locality' : 'unconfirmed', name: typed, confirmedBy: null };
    return;
  }
  adopt(f, 'village', villageName(best), best.sim);
  setVillageMatch(out, best);
}

/**
 * The pincode points to another district than the one given, so the village was looked up
 * in a district that may be wrong. Keep the values but make the operator check them, and
 * do not tie learned facts to that village.
 */
function distrustVillageMatch(out: ResolveResult) {
  for (const key of ['village', 'sub_district', 'block'] as const) {
    const field = out.fields[key];
    if (field && field.source !== 'aadhaar_qr') field.needsReview = true;
  }
  out.village = null;
  if (out.place?.confirmedBy) out.place = { kind: 'unconfirmed', name: out.place.name, confirmedBy: null };
}

/** Post office from the pincode's office list. */
function layerPostOffice(out: ResolveResult, offices: Office[]) {
  const f = out.fields;
  if (!offices.length) return;
  const names = offices.map((o) => postOfficeDisplay(o.office_name));
  if (f.post_office) {
    if (f.post_office.source === 'aadhaar_qr') return;
    const typed = postOfficeKey(f.post_office.value);
    const scored = offices.map((o, i) => ({ name: names[i], sim: keySimilarity(typed, o.office_key) })).sort((a, b) => b.sim - a.sim);
    if (scored[0].sim >= 0.5) adopt(f, 'post_office', scored[0].name, scored[0].sim);
    else { f.post_office.needsReview = true; out.options.post_office = names; }
    return;
  }
  if (offices.length === 1) {
    f.post_office = { value: names[0], source: 'reference', confidence: 0.8, needsReview: false };
    return;
  }
  // Branch offices are usually named after the village they sit in.
  const villageKey = f.village ? placeKey(f.village.value) : '';
  const same = villageKey ? offices.findIndex((o) => o.office_key === villageKey) : -1;
  if (same >= 0) f.post_office = { value: names[same], source: 'reference', confidence: 0.8, needsReview: true };
  out.options.post_office = names;
}

export function scopeKeyFor(village: VillageMatch | null, fields: ResolveResult['fields']): string | null {
  if (village) return `v:${village.code}`;
  const parts = [fields.state, fields.district, fields.village].map((x) => (x ? placeKey(x.value) : ''));
  return parts.every(Boolean) ? `k:${parts.join('|')}` : null;
}

export function learnedConfidence(fact: { status: string; support_count: number; correction_count: number }): number {
  if (fact.status === 'verified') return 0.97;
  const penalty = 0.1 * fact.correction_count;
  if (fact.status === 'trusted') return round(Math.max(0.5, Math.min(0.92, 0.75 + 0.03 * fact.support_count) - penalty));
  return round(Math.max(0.3, Math.min(0.7, 0.4 + 0.1 * fact.support_count) - penalty));
}

/** Learned facts fill what the official data lacks, and check what the operator typed. */
async function layerLearned(db: Db, out: ResolveResult) {
  if (!out.scopeKey) return;
  const { rows } = await db.query(
    `SELECT fact_kind, value, value_key, status, support_count, correction_count
       FROM address_facts
      WHERE scope_key = $1 AND fact_kind = ANY($2::text[]) AND status <> 'rejected'
      ORDER BY (status = 'verified') DESC, support_count DESC, updated_at DESC`,
    [out.scopeKey, LEARNED_KINDS],
  );
  for (const kind of LEARNED_KINDS) {
    const facts = rows.filter((r: any) => r.fact_kind === kind);
    if (!facts.length) continue;
    const [top, second] = facts;
    const conflict = !!second && top.status !== 'verified' && second.support_count * 2 >= top.support_count;
    const current = out.fields[kind];
    if (!current) {
      const confidence = learnedConfidence(top);
      out.fields[kind] = {
        value: top.value,
        source: 'learned',
        confidence: conflict ? round(confidence * 0.7) : confidence,
        needsReview: conflict || top.status === 'candidate',
        ...(conflict ? { conflict: true } : {}),
      };
      if (facts.length > 1) out.fields[kind]!.alternatives = facts.slice(1, 4).map((r: any) => r.value);
      continue;
    }
    if (current.source === 'aadhaar_qr') continue;
    const typedKey = placeKey(current.value);
    const agrees = facts.find((r: any) => r.value_key === typedKey);
    if (agrees && agrees === top) {
      current.confidence = Math.max(current.confidence, learnedConfidence(top));
    } else if (top.status !== 'candidate') {
      current.needsReview = true;
      addAlternative(current, top.value);
    }
  }
}

export interface ResolveRequest {
  qr?: string;
  input?: AddressInput;
}

export async function resolveAddress(db: Db, req: ResolveRequest, keys?: KeyObject[]): Promise<ResolveResult> {
  const zero = layerZero(req.qr, keys);
  const out: ResolveResult = { fields: { ...zero.fields }, qr: zero.outcome, village: null, place: null, options: {}, scopeKey: null };

  for (const key of ADDRESS_FIELDS) {
    const typed = clean(req.input?.[key]);
    if (!typed) continue;
    const existing = out.fields[key];
    if (existing) addAlternative(existing, typed);
    else out.fields[key] = { value: typed, source: 'operator', confidence: 0.8, needsReview: false };
  }

  const { districtCodes, offices, pinConflict } = await layerReference(db, out);
  if (zero.address) await confirmQrVillage(db, out, zero.address, districtCodes);
  else await layerVillage(db, out, districtCodes);
  if (pinConflict) distrustVillageMatch(out);
  layerPostOffice(out, offices);
  out.scopeKey = scopeKeyFor(out.village, out.fields);
  // Police station: only from the operator or learned facts. Neither the QR nor the
  // official data has one, and a guess would be copied into forms as if it were known.
  await layerLearned(db, out);
  return out;
}

