import { pool } from '@cybercontrol/svc-knowledge/db-adapter';

// Ported from backend/src/services/deriveProfile.ts — KEEP IN SYNC with that file.
//
// WHY THIS EXISTS: profiles.data is intentionally stored EMPTY ('{}'). The real customer fields
// (name, father_name, dob, aadhaar_number, marks…) are NOT stored on the profile row — they are
// derived on demand from the per-document extractions in extraction_cache. The backend's
// /api/customers/persons/:id already does this; the extension's /api/profiles/:id did NOT, so the
// extension saw an empty profile (0% complete). This restores parity.

// Authority for identity fields — higher wins (mirrors extraction.ts)
const DOC_AUTHORITY = {
  aadhaar: 100, passport: 90, pan: 80, voter_id: 70, driving_license: 70, ration_card: 60,
  marksheet_10th: 40, marksheet_12th: 40, marksheet_graduation: 40, marksheet_postgrad: 40,
  certificate: 30, result: 30, admit_card: 30, bank_passbook: 50, form: 10, other: 10,
};
const IDENTITY_FIELDS = new Set(['name','father_name','mother_name','husband_name','dob','gender','nationality','category','religion','aadhaar_number','pan_number','voter_id_number','address','permanent_address','phone','email','city','district','state','pincode']);

function personKeyOf(profile: any) {
  return String(profile?.displayLabel || profile?.name || '')
    .toLowerCase()
    .replace(/[^a-z\u0900-\u097F]/g, '')
    .trim();
}

function extractionGroupKey(phone: any, personKey: any) {
  return String(phone || '') + '\0' + String(personKey || '');
}

/** Merge extraction_cache rows for one person. overrides = operator-confirmed fields. */
export function mergeExtractionRows(rows: any[], phone: any, overrides: any = {}) {
  const result: any = {};
  for (const row of rows || []) {
    const sugg = row.suggested || {};
    for (const [k, v] of Object.entries(sugg)) {
      if (k === 'document_type') continue;
      const nv: any = v;
      if (!nv || (typeof nv === 'object' && !String(nv.value ?? '').trim())) continue;
      const nvValRaw = String(nv.value ?? '').trim();
      // Guard: a "degree" that is really a school-level exam name is mis-placed — skip it.
      if (k === 'degree' && /intermediate|secondary|matric|10\+2|high school|class (10|12)/i.test(nvValRaw)) continue;
      const cur: any = result[k];
      if (!cur) { result[k] = nv; continue; }
      const curAuth = DOC_AUTHORITY[cur.documentType || ''] ?? 0;
      const nvAuth = DOC_AUTHORITY[nv.documentType || ''] ?? 0;
      const curVal = String(cur.value ?? '').trim().toLowerCase();
      const nvVal = String(nv.value ?? '').trim().toLowerCase();
      if (curVal === nvVal) { // agreement → boost confidence
        result[k] = { ...cur, confidence: Math.min(0.99, (cur.confidence ?? 0.85) + 0.05), needsReview: false };
      } else if (IDENTITY_FIELDS.has(k)) {
        if (nvAuth > curAuth) result[k] = nv; // higher-authority doc wins identity
      } else if ((nv.confidence ?? 0) > (cur.confidence ?? 0) + 0.1) {
        result[k] = nv;
      }
    }
  }
  for (const [k, v] of Object.entries(overrides || {})) {
    const ov: any = v;
    // address_engine: address values the operator ticked after picking an LGD village.
    if (ov && (ov.source === 'manual' || ov.source === 'document_corrected' || ov.source === 'address_engine')) result[k] = ov;
  }
  if (!result.phone || !String(result.phone?.value ?? '').trim()) {
    const mobile = String(phone || '').slice(-10);
    if (/^[6-9]\d{9}$/.test(mobile)) result.phone = { value: mobile, source: 'whatsapp', confidence: 0.95, needsReview: false };
  }
  return result;
}

/**
 * Derive a person's profile from their per-document extractions (NO stored blob).
 * overrides = operator-confirmed fields (profiles.data) which always win.
 */
export async function deriveProfile(workspaceId: any, phone: any, personKey: any, overrides: any = {}) {
  const { rows } = await pool.query(
    `SELECT suggested, created_at FROM extraction_cache
     WHERE workspace_id = $1 AND phone = $2 AND person_key = $3 ORDER BY created_at`,
    [workspaceId, phone, personKey]
  );
  return mergeExtractionRows(rows, phone, overrides);
}

/**
 * One extraction_cache read for the workspace, then derive every listed profile in memory.
 * Used so the extension customer list already has fields for instant details.
 */
export async function deriveProfilesForWorkspace(workspaceId: any, profiles: any[]) {
  if (!Array.isArray(profiles) || !profiles.length) return profiles || [];
  const { rows } = await pool.query(
    `SELECT phone, person_key, suggested, created_at FROM extraction_cache
     WHERE workspace_id = $1 ORDER BY created_at`,
    [workspaceId]
  );
  const groups = new Map<string, any[]>();
  for (const row of rows) {
    const k = extractionGroupKey(row.phone, row.person_key);
    const g = groups.get(k);
    if (g) g.push(row);
    else groups.set(k, [row]);
  }
  for (const profile of profiles) {
    const k = extractionGroupKey(profile.phone, personKeyOf(profile));
    profile.data = mergeExtractionRows(groups.get(k) || [], profile.phone, profile.data || {});
  }
  return profiles;
}
