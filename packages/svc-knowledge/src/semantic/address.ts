import { normalizeToken } from './text.js';

export const ADDRESS_KEYS = [
  'village', 'post_office', 'police_station', 'block',
  'sub_district', 'district', 'state', 'pin_code',
] as const;

export type AddressKey = (typeof ADDRESS_KEYS)[number];
export type AddressParts = Partial<Record<AddressKey, string | null | undefined>>;
export type AddressLifecycle =
  | 'candidate' | 'repeated' | 'document_corroborated' | 'employee_verified';

export interface EvidenceCounts {
  /** Distinct profiles that entered this address. Repeat submissions do not add. */
  distinctProfiles: number;
  applicationPrints: number;
  employeeConfirmations: number;
}

export function normalizeAddressParts(parts: AddressParts): Record<AddressKey, string> {
  const out = {} as Record<AddressKey, string>;
  for (const key of ADDRESS_KEYS) {
    const value = parts[key];
    // PIN codes are digits only, other components use the shared token form.
    out[key] = key === 'pin_code'
      ? String(value ?? '').replace(/\D/g, '')
      : normalizeToken(value);
  }
  return out;
}

/**
 * Evidence states are not sequential. An employee can verify a fresh candidate
 * directly, so the strongest evidence present decides the state.
 */
export function deriveLifecycle(counts: EvidenceCounts, minProfiles = 2): AddressLifecycle {
  if (counts.employeeConfirmations > 0) return 'employee_verified';
  if (counts.applicationPrints > 0) return 'document_corroborated';
  if (counts.distinctProfiles >= minProfiles) return 'repeated';
  return 'candidate';
}

/**
 * Components where both records have a value and the values differ.
 * A record that only adds detail (one side empty) is not a conflict.
 */
export function differingComponents(
  a: Record<AddressKey, string>,
  b: Record<AddressKey, string>,
): AddressKey[] {
  return ADDRESS_KEYS.filter((key) => a[key] && b[key] && a[key] !== b[key]);
}

export type FieldSupport = 'operator_supplied' | 'employee_verified'
  | 'document_corroborated' | 'repeated' | 'candidate';

export interface SuggestionField {
  value: string;
  support: FieldSupport;
  /** True when the operator must confirm this component before use. */
  needsConfirmation: boolean;
  reasons: string[];
}

export interface AddressSuggestion {
  addressId: string;
  lifecycle: AddressLifecycle;
  score: number;
  matchedBy: 'exact' | 'semantic';
  evidence: EvidenceCounts;
  openConflict: boolean;
  fields: Partial<Record<AddressKey, SuggestionField>>;
}

const LIFECYCLE_WEIGHT: Record<AddressLifecycle, number> = {
  candidate: 0,
  repeated: 0.05,
  document_corroborated: 0.1,
  employee_verified: 0.2,
};

/**
 * Per-field provenance. A field the operator already typed is echoed back as
 * operator_supplied. An inferred field inherits the entity's evidence state,
 * and only document-corroborated or employee-verified data skips confirmation.
 */
export function buildSuggestionFields(
  row: Record<string, string | null>,
  query: Record<AddressKey, string>,
  lifecycle: AddressLifecycle,
  evidence: EvidenceCounts,
  openConflict: boolean,
): Partial<Record<AddressKey, SuggestionField>> {
  const trusted = lifecycle === 'employee_verified' || lifecycle === 'document_corroborated';
  const fields: Partial<Record<AddressKey, SuggestionField>> = {};
  for (const key of ADDRESS_KEYS) {
    const value = row[key];
    if (!value) continue;
    const supplied = query[key] && query[key] === normalizeAddressParts({ [key]: value })[key];
    const reasons: string[] = [];
    if (supplied) reasons.push('matches operator input');
    if (evidence.employeeConfirmations) reasons.push(`${evidence.employeeConfirmations} employee confirmation(s)`);
    if (evidence.applicationPrints) reasons.push(`${evidence.applicationPrints} application print(s)`);
    if (evidence.distinctProfiles) reasons.push(`${evidence.distinctProfiles} distinct profile(s)`);
    if (openConflict) reasons.push('open conflict with another record');
    fields[key] = {
      value,
      support: supplied ? 'operator_supplied' : lifecycle,
      needsConfirmation: !supplied && (!trusted || openConflict),
      reasons,
    };
  }
  return fields;
}

export function rankScore(similarity: number, lifecycle: AddressLifecycle, openConflict: boolean): number {
  return similarity + LIFECYCLE_WEIGHT[lifecycle] - (openConflict ? 0.1 : 0);
}
