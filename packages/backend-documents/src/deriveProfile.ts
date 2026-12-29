import { pool } from '@cybercontrol/backend-core';
import { FIRM_FILING_SOURCES_SQL } from './reading-keys.js';

// Authority for identity fields — higher wins (mirrors extraction.ts)
const DOC_AUTHORITY: Record<string, number> = {
  aadhaar: 100, passport: 90, pan: 80, voter_id: 70, driving_license: 70, ration_card: 60,
  marksheet_10th: 40, marksheet_12th: 40, marksheet_graduation: 40, marksheet_postgrad: 40,
  certificate: 30, result: 30, admit_card: 30, ayushman: 55, bank_passbook: 50, form: 10, other: 10,
};
const IDENTITY_FIELDS = new Set(['name','first_name','middle_name','last_name','father_name','mother_name','husband_name','dob','gender','nationality','category','religion','marital_status','aadhaar_number','pan_number','voter_id_number','address','permanent_address','village','post_office','police_station','block','sub_district','sub_division','ward_no','phone','email','city','district','state','pincode']);

/**
 * Saved profile values (profiles.data) that win over document extractions: typed by the
 * operator (manual), corrected in the extraction review (document_corrected), imported from a
 * shared profile (shared), or address values the operator ticked after picking an LGD village
 * (address_engine). Anything else is a document value and competes by document authority.
 */
const OPERATOR_SOURCES = new Set(['manual', 'document_corrected', 'shared', 'address_engine']);
export function isOperatorConfirmed(source: unknown): boolean {
  return typeof source === 'string' && OPERATOR_SOURCES.has(source);
}

/**
 * Which extraction rows are a person's. Without personId: by phone and person key (the old rule).
 * With personId a firm filing is the truth: every reading of a file firmly filed under the person
 * (person_source 'operator' or 'name'), plus a phone + key match for a file that is not firmly
 * filed under anyone. Readings used to be found by key alone, so a moved file, a renamed person or
 * a reading saved without a key or under another phone spelling was missing from the profile
 * (about half the filed files in one cafe, Dec 2026). A time pin ('nearby', 'only_person') is a
 * guess: its reading counts for the pinned person only when it has no person key (no one else's
 * key can claim it; most pinned readings, Dec 2026). A pinned reading with a key counts by key,
 * the same rule as syncReadingKeys and the extension, so the two never give one reading to
 * different people. Two disjoint branches (UNION ALL), so the first one can use
 * idx_drive_files_person. Exported for the DB tests.
 */
export const PERSON_READINGS_SQL = `SELECT c.suggested, c.created_at FROM drive_files f
  JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
  WHERE f.workspace_id = $1 AND f.person_id = $4::uuid
    AND (f.person_source IN ${FIRM_FILING_SOURCES_SQL} OR (f.person_source IN ('nearby', 'only_person') AND c.person_key IS NULL))
  UNION ALL
  SELECT c.suggested, c.created_at FROM extraction_cache c
  WHERE c.workspace_id = $1 AND c.phone = $2 AND c.person_key = $3 AND NOT EXISTS (
    SELECT 1 FROM drive_files f WHERE f.id = c.file_id AND f.workspace_id = c.workspace_id
       AND f.person_id IS NOT NULL AND f.person_source IN ${FIRM_FILING_SOURCES_SQL})
  ORDER BY created_at`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Derive a person's profile from their per-document extractions (NO stored blob).
 * overrides = operator-confirmed fields (profiles.data) which always win.
 * opts.personId: also read every file filed under this person (PERSON_READINGS_SQL). Pass it
 * whenever the person is known.
 */
export async function deriveProfile(
  workspaceId: string, phone: string, personKey: string, overrides: any = {}, opts: { personId?: string | null } = {},
): Promise<Record<string, any>> {
  const personId = opts.personId && UUID.test(String(opts.personId)) ? String(opts.personId) : null;
  const { rows } = personId
    ? await pool.query(PERSON_READINGS_SQL, [workspaceId, phone, personKey, personId])
    : await pool.query(
      `SELECT suggested, created_at FROM extraction_cache
       WHERE workspace_id = $1 AND phone = $2 AND person_key = $3 ORDER BY created_at`,
      [workspaceId, phone, personKey],
    );
  const result: Record<string, any> = {};
  for (const row of rows) {
    const sugg = row.suggested || {};
    for (const [k, v] of Object.entries(sugg)) {
      if (k === 'document_type') continue;
      const nv = v as any;
      if (!nv || (typeof nv === 'object' && (nv.value == null || nv.value === ''))) continue;
      // Coerce nested objects (subject→marks maps) to strings — React cannot render objects (#31).
      if (nv && typeof nv === 'object' && nv.value != null && typeof nv.value === 'object') {
        try {
          nv.value = Object.entries(nv.value as Record<string, unknown>)
            .map(([sk, sv]) => `${sk}: ${sv == null ? '' : String(sv)}`)
            .join(', ');
        } catch {
          nv.value = JSON.stringify(nv.value);
        }
      }
      const nvValRaw = String(nv.value ?? '').trim();
      if (!nvValRaw) continue;
      // Guard: a "degree" that is really a school-level exam name is mis-placed (from a null-typed doc) — skip it.
      if (k === 'degree' && /intermediate|secondary|matric|10\+2|high school|class (10|12)/i.test(nvValRaw)) continue;
      const cur = result[k];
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
  // Build documentId → documentType from cache so overrides that lost type still organise as doc cards.
  // Also look up by file_id: some caches (e.g. bank) were written without phone/person_key, so the
  // phone+person query above misses them — that was why Bank became a generic "From Document" card.
  const typeByDocId: Record<string, string> = {};
  const ingestSuggested = (sugg: any, fileId?: string) => {
    if (!sugg || typeof sugg !== 'object') return;
    const topType = sugg.document_type?.value || sugg.document_type;
    if (fileId && topType && String(topType) !== 'other') typeByDocId[String(fileId)] = String(topType);
    for (const nv of Object.values(sugg)) {
      const o = nv as any;
      if (!o || typeof o !== 'object') continue;
      const id = o.documentId != null ? String(o.documentId) : (fileId || '');
      const t = o.documentType != null ? String(o.documentType).trim() : '';
      if (id && t && t !== 'other') typeByDocId[id] = t;
    }
  };
  for (const row of rows) ingestSuggested(row.suggested);
  const overrideDocIds = [
    ...new Set(
      Object.values(overrides || {})
        .map((v: any) => (v && v.documentId != null ? String(v.documentId) : ''))
        .filter(Boolean),
    ),
  ].filter((id) => !typeByDocId[id]);
  if (overrideDocIds.length) {
    try {
      const { rows: byFile } = await pool.query(
        `SELECT file_id, suggested FROM extraction_cache
         WHERE workspace_id = $1 AND file_id = ANY($2::text[])`,
        [workspaceId, overrideDocIds],
      );
      for (const row of byFile) ingestSuggested(row.suggested, row.file_id);
    } catch (e: any) {
      console.warn('[deriveProfile] file_id type lookup failed', e.message);
    }
  }

  // operator overrides always win (but never promote pipeline metadata into profile fields)
  const OVERRIDE_NOISE = new Set(['needs_type', 'document_type', 'document_label']);
  // Bank extracts must not keep OCR junk address lines (S/O …) — lean banking keys only
  const BANK_DENY = new Set(['address', 'city', 'state', 'pincode', 'village', 'district', 'post_office']);
  for (const [k, v] of Object.entries(overrides || {})) {
    if (OVERRIDE_NOISE.has(k)) continue;
    const ov = v as any;
    if (ov && isOperatorConfirmed(ov.source)) {
      const enriched = { ...ov };
      const id = enriched.documentId != null ? String(enriched.documentId) : '';
      if (id && !enriched.documentType && typeByDocId[id]) {
        enriched.documentType = typeByDocId[id];
      }
      const effectiveType = String(enriched.documentType || typeByDocId[id] || '');
      if (effectiveType === 'bank_passbook' && BANK_DENY.has(k)) continue;
      result[k] = enriched;
    }
  }
  // Drop metadata keys if they somehow landed from cache
  delete result.needs_type;
  delete result.document_type;
  // auto-fill mobile from the WhatsApp number if no doc provided one
  if (!result.phone || !String(result.phone?.value ?? '').trim()) {
    const mobile = String(phone).slice(-10);
    if (/^[6-9]\d{9}$/.test(mobile)) result.phone = { value: mobile, source: 'whatsapp', confidence: 0.95, needsReview: false };
  }

  // ── Name synthesis: derive full name ↔ parts ──
  const val = (k: string) => String(result[k]?.value ?? '').trim();
  // If we have parts but no full name, synthesize it
  if (!val('name') && val('first_name')) {
    const parts = [val('first_name'), val('middle_name'), val('last_name')].filter(Boolean);
    result.name = { value: parts.join(' '), source: 'derived', confidence: 0.95, needsReview: false };
  }
  // If we have full name but no parts, split it (simple heuristic — AI should provide parts for new extractions)
  if (val('name') && !val('first_name')) {
    const parts = val('name').split(/\s+/);
    result.first_name = { value: parts[0] || '', source: 'derived', confidence: 0.9, needsReview: false };
    if (parts.length >= 3) {
      result.middle_name = { value: parts.slice(1, -1).join(' '), source: 'derived', confidence: 0.85, needsReview: false };
      result.last_name = { value: parts[parts.length - 1], source: 'derived', confidence: 0.9, needsReview: false };
    } else if (parts.length === 2) {
      result.last_name = { value: parts[1], source: 'derived', confidence: 0.9, needsReview: false };
    }
  }

  return result;
}
