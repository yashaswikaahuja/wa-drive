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

export interface ResolveResult {
  fields: Partial<Record<AddressField, ResolvedField>>;
  qr: QrOutcome;
  village: VillageMatch | null;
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

function addAlternative(field: ResolvedField, value: string) {
  if (!value || placeKey(value) === placeKey(field.value)) return;
  field.alternatives = [...new Set([...(field.alternatives ?? []), value])];
}

interface Office { office_name: string; office_key: string; district_name: string; district_key: string; state_name: string; state_key: string }
interface District { district_code: number; district_name: string; district_key: string; state_name: string; sim: number }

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

async function matchDistricts(db: Db, districtKey: string, stateKey: string | null): Promise<District[]> {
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

/** Village in LGD, and the sub-district and block that come with it. */
async function layerVillage(db: Db, out: ResolveResult, districtCodes: number[]) {
  const f = out.fields;
  if (!f.village || !districtCodes.length) return;
  const key = placeKey(f.village.value);
  if (!key) return;
  const { rows } = await db.query(
    `SELECT village_code, village_name, subdistrict_name, block_name, district_name, state_name,
            similarity(village_key, $1) AS sim
       FROM geo_villages
      WHERE district_code = ANY($2::int[]) AND village_key % $1
      ORDER BY sim DESC, village_name
      LIMIT 8`,
    [key, districtCodes],
  );
  let candidates = rows.map((r: any) => ({ ...r, sim: Number(r.sim) }));
  if (!candidates.length) {
    if (f.village.source === 'operator') f.village.needsReview = true;
    return;
  }

  const topSim = candidates[0].sim;
  let tied = candidates.filter((c: any) => c.sim >= topSim - 0.02);
  // Same village name twice in one district is common. Narrow with sub-district or block.
  for (const narrow of ['sub_district', 'block'] as const) {
    if (tied.length <= 1 || !f[narrow]) continue;
    const want = placeKey(f[narrow]!.value);
    const column = narrow === 'sub_district' ? 'subdistrict_name' : 'block_name';
    const hit = tied.filter((c: any) => c[column] && keySimilarity(want, placeKey(c[column])) >= 0.6);
    if (hit.length) tied = hit;
  }

  const label = (c: any) => [c.village_name, c.subdistrict_name].filter(Boolean).join(', ');
  if (tied.length > 1) {
    f.village.needsReview = true;
    out.options.village = tied.map(label);
    return;
  }

  const best = tied[0];
  const runnerUp = candidates.find((c: any) => c.village_code !== best.village_code);
  const margin = runnerUp ? best.sim - runnerUp.sim : 1;
  out.village = {
    code: best.village_code,
    name: best.village_name,
    subDistrict: best.subdistrict_name ?? null,
    block: best.block_name ?? null,
    district: best.district_name,
    state: best.state_name,
  };
  if (f.village.source !== 'aadhaar_qr') {
    adopt(f, 'village', best.village_name, best.sim);
    if (margin < 0.1) f.village!.needsReview = true;
    if (f.village!.needsReview) out.options.village = candidates.slice(0, 5).map(label);
  }
  if (best.subdistrict_name) adopt(f, 'sub_district', best.subdistrict_name, f.sub_district ? keySimilarity(placeKey(f.sub_district.value), placeKey(best.subdistrict_name)) : 0.9);
  if (best.block_name) adopt(f, 'block', best.block_name, f.block ? keySimilarity(placeKey(f.block.value), placeKey(best.block_name)) : 0.9);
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
  const out: ResolveResult = { fields: { ...zero.fields }, qr: zero.outcome, village: null, options: {}, scopeKey: null };

  for (const key of ADDRESS_FIELDS) {
    const typed = clean(req.input?.[key]);
    if (!typed) continue;
    const existing = out.fields[key];
    if (existing) addAlternative(existing, typed);
    else out.fields[key] = { value: typed, source: 'operator', confidence: 0.8, needsReview: false };
  }

  const { districtCodes, offices, pinConflict } = await layerReference(db, out);
  if (zero.address) await preferLocationAsVillage(db, out, zero.address, districtCodes);
  await layerVillage(db, out, districtCodes);
  if (pinConflict) distrustVillageMatch(out);
  layerPostOffice(out, offices);
  out.scopeKey = scopeKeyFor(out.village, out.fields);
  await layerLearned(db, out);
  guessPoliceStation(out);
  return out;
}

/** Words that mark a locality inside a village or town, not a village itself. */
const LOCALITY = /\d|\b(ward|tola|tole|mohalla|muhalla|colony|nagar|road|rd|lane|gali|sector|near|block|chowk|bazar|bazaar|market|basti|para|pada)\b/i;

/**
 * UIDAI often stores the village as "location" and the post-office or block town as "vtc"
 * (location "charwara", vtc "Atri", PO "Atri", sub-district "Atri"). The village is then the
 * location; the vtc town is still kept as the post office or sub-district. Checked against
 * the LGD village list when the district has one, so "Ward 4, Rampur" stays as it is.
 */
async function preferLocationAsVillage(db: Db, out: ResolveResult, address: AadhaarQrAddress, districtCodes: number[]) {
  const location = clean(address.location);
  const vtc = clean(address.vtc);
  const key = placeKey(location);
  if (!key || key === placeKey(vtc) || LOCALITY.test(location)) return;
  const vtcKey = placeKey(vtc);
  const vtcIsTown = !vtcKey || vtcKey === placeKey(clean(address.post_office)) || vtcKey === placeKey(clean(address.sub_district));
  if (!vtcIsTown) return;

  if (districtCodes.length) {
    const { rows } = await db.query(
      `SELECT count(*)::int AS villages,
              count(*) FILTER (WHERE similarity(village_key, $1) >= 0.6)::int AS hits
         FROM geo_villages WHERE district_code = ANY($2::int[])`,
      [key, districtCodes],
    );
    // With the district's village list loaded, the location must be one of its villages.
    if (rows[0]?.villages > 0 && !rows[0]?.hits) return;
  }

  const village = out.fields.village;
  const confidence = out.fields.pincode?.confidence ?? village?.confidence ?? 0.9;
  out.fields.village = { value: location, source: 'aadhaar_qr', confidence, needsReview: false };
  for (const alt of village?.alternatives ?? []) addAlternative(out.fields.village, alt);
  const line = [address.house, address.street, address.landmark].map(clean).filter(Boolean).join(', ');
  if (line && out.fields.address) out.fields.address.value = line;
  else if (!line && out.fields.address?.source === 'aadhaar_qr') delete out.fields.address;
}

/**
 * Neither the Aadhaar QR nor the official data has a police station. When nothing has been
 * learned for the village yet, offer the block or sub-district town, which in most rural
 * areas has a thana of the same name. Always marked for review, and never counted as
 * evidence by the learning layer.
 */
function guessPoliceStation(out: ResolveResult) {
  const f = out.fields;
  if (f.police_station) return;
  const towns = [...new Set([f.block?.value, f.sub_district?.value].map(clean).filter(Boolean))];
  if (!towns.length) return;
  f.police_station = { value: towns[0], source: 'reference', confidence: 0.5, needsReview: true };
  if (towns.length > 1) f.police_station.alternatives = towns.slice(1);
}
