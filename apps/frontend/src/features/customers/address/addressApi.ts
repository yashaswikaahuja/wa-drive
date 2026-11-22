// Client for POST /api/address/resolve (packages/backend-address) and the pure logic that
// turns its answer into reviewable suggestion rows.
import api from '../../../shared/api';

export type EngineField =
  | 'address' | 'village' | 'post_office' | 'police_station' | 'block'
  | 'sub_district' | 'district' | 'state' | 'pincode';

export type FieldSource = 'aadhaar_qr' | 'operator' | 'reference' | 'learned';

export interface ResolvedField {
  value: string;
  source: FieldSource;
  confidence: number;
  needsReview: boolean;
  alternatives?: string[];
  conflict?: boolean;
}

export interface ResolveResult {
  fields: Partial<Record<EngineField, ResolvedField>>;
  qr: { status: 'absent' | 'used' | 'failed' | 'rejected'; signature?: 'valid' | 'invalid' | 'unverified'; reason?: string };
  options: Partial<Record<EngineField, string[]>>;
}

/** Engine field, the profile key it is saved under, and its label. Order = display order. */
export const ADDRESS_FIELDS: { field: EngineField; profileKey: string; label: string }[] = [
  { field: 'address', profileKey: 'address', label: 'Current Address' },
  { field: 'village', profileKey: 'village', label: 'Village' },
  { field: 'post_office', profileKey: 'post_office', label: 'Post Office' },
  { field: 'police_station', profileKey: 'police_station', label: 'Police Station' },
  { field: 'block', profileKey: 'block', label: 'Block' },
  { field: 'sub_district', profileKey: 'sub_district', label: 'Sub-District / Tehsil' },
  { field: 'district', profileKey: 'district', label: 'District' },
  { field: 'state', profileKey: 'state', label: 'State' },
  { field: 'pincode', profileKey: 'pincode', label: 'PIN Code' },
];

/** Saved on accepted values so a later edit counts as a correction (backend-address learning). */
export const ENGINE_SOURCE = 'address_engine';

export type AddressInput = Partial<Record<EngineField, string>>;

export function inputFromProfile(flat: Record<string, string>): AddressInput {
  const input: AddressInput = {};
  for (const { field, profileKey } of ADDRESS_FIELDS) {
    const v = (flat[profileKey] || (field === 'address' ? flat.permanent_address : '') || '').trim();
    if (v) input[field] = v;
  }
  return input;
}

export async function resolveAddress(body: { input: AddressInput; qr?: string; profileId?: string }): Promise<ResolveResult> {
  const r = await api.post('/address/resolve', body);
  return r.data;
}

export interface SuggestionRow {
  field: EngineField;
  profileKey: string;
  label: string;
  current: string;
  suggested: string;
  source: FieldSource;
  confidence: number;
  needsReview: boolean;
  conflict: boolean;
  choices: string[];
  /** Pre-ticked: safe to apply without the operator looking twice. */
  recommended: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/** Rows worth showing: a value that would change or fill the profile, or one the engine doubts. */
export function suggestionRows(result: ResolveResult, flat: Record<string, string>): SuggestionRow[] {
  const rows: SuggestionRow[] = [];
  for (const { field, profileKey, label } of ADDRESS_FIELDS) {
    const f = result.fields[field];
    if (!f || !f.value) continue;
    const current = (flat[profileKey] || '').trim();
    const changes = !same(current, f.value);
    if (!changes && !f.needsReview) continue;
    const choices = [...new Set([...(result.options[field] || []), ...(f.alternatives || [])])]
      .filter((c) => !same(c, f.value));
    rows.push({
      field, profileKey, label, current,
      suggested: f.value,
      source: f.source,
      confidence: f.confidence,
      needsReview: f.needsReview,
      conflict: !!f.conflict,
      choices,
      // Never pre-tick a rewrite of a typed street address; the QR line format differs.
      recommended: changes && !f.needsReview && !(field === 'address' && current !== ''),
    });
  }
  return rows;
}

/** Village options come back as "Village, Sub-district". */
export function splitVillageOption(option: string): { village: string; subDistrict?: string } {
  const [village, ...rest] = option.split(',').map((s) => s.trim());
  return rest.length ? { village, subDistrict: rest.join(', ') } : { village };
}

export function qrMessage(qr: ResolveResult['qr']): string | null {
  if (qr.status === 'used') {
    return qr.signature === 'valid'
      ? 'Aadhaar QR read and verified.'
      : 'Aadhaar QR read. Signature not checked on this server.';
  }
  if (qr.status === 'rejected') return 'This QR failed the UIDAI signature check, so it was ignored.';
  if (qr.status === 'failed') {
    return qr.reason === 'legacy_xml_qr'
      ? 'This is an old Aadhaar QR without a signature. Checked the typed address instead.'
      : 'Could not read this QR. Checked the typed address instead.';
  }
  return null;
}

export const SOURCE_LABEL: Record<FieldSource, string> = {
  aadhaar_qr: 'Aadhaar QR',
  reference: 'Official list',
  learned: 'Learned',
  operator: 'Typed',
};
