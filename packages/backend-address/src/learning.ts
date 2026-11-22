/**
 * Layer 3: learn the address facts official data does not have.
 *
 * Evidence comes from operators (typing a value, accepting or correcting a suggestion),
 * from documents, from signed Aadhaar QR codes, and from employees in the owner panel.
 * Each fact is (kind, place, value). A place can hold several values; they compete on
 * evidence and none overwrites another.
 *
 * Status rules, recomputed from the evidence rows after every write:
 *   verified   an employee confirmed it (only an employee can undo it)
 *   rejected   an employee rejected it
 *   trusted    a valid signed QR backed it with no corrections, or support >= 3 from
 *              >= 2 workspaces with corrections below half the support
 *   candidate  anything else; shown to operators as a suggestion that needs review
 */
import { createHash } from 'node:crypto';
import { placeKey, postOfficeDisplay, postOfficeKey } from './normalize.js';
import { LEARNED_KINDS, resolveAddress, type AddressInput, type Db, type LearnedKind, type ResolveResult } from './resolver.js';

export type EvidenceKind =
  | 'operator_entered' | 'operator_accepted' | 'operator_corrected'
  | 'document' | 'aadhaar_qr' | 'employee_verified' | 'employee_rejected';

/** Profile field source written by the UI when the operator takes an engine suggestion. */
export const ENGINE_SOURCE = 'address_engine';

export function subjectHash(profileId: string): string {
  return createHash('sha256').update(`profile:${profileId}`).digest('hex');
}

function valueKeyFor(kind: LearnedKind, value: string): string {
  return kind === 'post_office' ? postOfficeKey(value) : placeKey(value);
}

function displayFor(kind: LearnedKind, value: string): string {
  const v = value.replace(/\s+/g, ' ').trim();
  return kind === 'post_office' ? postOfficeDisplay(v) : v;
}

const RECOMPUTE_SQL = `
UPDATE address_facts f
   SET support_count = s.support,
       workspace_count = s.workspaces,
       updated_at = now(),
       status = CASE
         WHEN f.status IN ('verified', 'rejected') THEN f.status
         WHEN s.qr > 0 AND f.correction_count = 0 THEN 'trusted'
         WHEN s.support >= 3 AND s.workspaces >= 2 AND f.correction_count * 2 < s.support THEN 'trusted'
         ELSE 'candidate'
       END
  FROM (
    SELECT COALESCE(SUM(CASE e.evidence_kind
             WHEN 'operator_corrected' THEN 2
             WHEN 'aadhaar_qr' THEN 3
             WHEN 'employee_verified' THEN 0
             WHEN 'employee_rejected' THEN 0
             ELSE 1 END), 0)::int AS support,
           COUNT(DISTINCT e.workspace_id)::int AS workspaces,
           COUNT(*) FILTER (WHERE e.evidence_kind = 'aadhaar_qr')::int AS qr
      FROM address_fact_evidence e
     WHERE e.fact_id = $1
  ) s
 WHERE f.id = $1
RETURNING f.status`;

export interface EvidenceInput {
  kind: LearnedKind;
  scopeKey: string;
  value: string;
  workspaceId: string | null;
  subject: string;
  evidence: EvidenceKind;
}

export async function recordEvidence(db: Db, input: EvidenceInput): Promise<string | null> {
  const value = displayFor(input.kind, input.value);
  const valueKey = valueKeyFor(input.kind, value);
  if (!valueKey || !input.scopeKey) return null;
  const { rows } = await db.query(
    `INSERT INTO address_facts (fact_kind, scope_key, value, value_key)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (fact_kind, scope_key, value_key) DO UPDATE SET updated_at = now()
     RETURNING id`,
    [input.kind, input.scopeKey, value, valueKey],
  );
  const id = rows[0].id as string;
  await db.query(
    `INSERT INTO address_fact_evidence (fact_id, workspace_id, subject_hash, evidence_kind)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [id, input.workspaceId, input.subject, input.evidence],
  );
  await db.query(RECOMPUTE_SQL, [id]);
  return id;
}

/** The operator replaced a suggested value. Count it against that value. */
export async function recordCorrection(db: Db, kind: LearnedKind, scopeKey: string, wrongValue: string): Promise<void> {
  const { rows } = await db.query(
    `UPDATE address_facts SET correction_count = correction_count + 1, updated_at = now()
      WHERE fact_kind = $1 AND scope_key = $2 AND value_key = $3
      RETURNING id`,
    [kind, scopeKey, valueKeyFor(kind, wrongValue)],
  );
  if (rows[0]) await db.query(RECOMPUTE_SQL, [rows[0].id]);
}

export async function verifyFact(db: Db, id: string, verifiedBy: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE address_facts SET status = 'verified', verified_by = $2, verified_at = now(), updated_at = now()
      WHERE id = $1 RETURNING id`,
    [id, verifiedBy],
  );
  if (!rows[0]) return false;
  await db.query(
    `INSERT INTO address_fact_evidence (fact_id, workspace_id, subject_hash, evidence_kind)
     VALUES ($1, NULL, $2, 'employee_verified') ON CONFLICT DO NOTHING`,
    [id, `employee:${verifiedBy}`],
  );
  return true;
}

export async function rejectFact(db: Db, id: string, rejectedBy: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE address_facts SET status = 'rejected', verified_by = $2, verified_at = now(), updated_at = now()
      WHERE id = $1 RETURNING id`,
    [id, rejectedBy],
  );
  if (!rows[0]) return false;
  await db.query(
    `INSERT INTO address_fact_evidence (fact_id, workspace_id, subject_hash, evidence_kind)
     VALUES ($1, NULL, $2, 'employee_rejected') ON CONFLICT DO NOTHING`,
    [id, `employee:${rejectedBy}`],
  );
  return true;
}

/** A signed QR proves which post office serves the village. */
export async function learnFromQr(db: Db, result: ResolveResult, workspaceId: string, profileId: string): Promise<void> {
  const po = result.fields.post_office;
  if (result.qr.status !== 'used' || result.qr.signature !== 'valid') return;
  if (!result.scopeKey || !po || po.source !== 'aadhaar_qr') return;
  await recordEvidence(db, {
    kind: 'post_office', scopeKey: result.scopeKey, value: po.value,
    workspaceId, subject: subjectHash(profileId), evidence: 'aadhaar_qr',
  });
}

type ProfileData = Record<string, { value?: unknown; source?: string; addressSource?: string } | undefined>;

const PROFILE_KEYS: Record<keyof AddressInput, string[]> = {
  address: ['address', 'permanent_address'],
  village: ['village'],
  post_office: ['post_office'],
  police_station: ['police_station'],
  block: ['block'],
  sub_district: ['sub_district', 'tehsil'],
  district: ['district'],
  state: ['state'],
  pincode: ['pincode'],
};

interface ProfileValue { value: string; source: string; addressSource?: string }

function profileValue(data: ProfileData, keys: string[]): ProfileValue | null {
  for (const k of keys) {
    const v = data[k]?.value;
    if (typeof v === 'string' && v.trim()) {
      return { value: v.trim(), source: data[k]?.source || 'manual', addressSource: data[k]?.addressSource };
    }
  }
  return null;
}

/** Values the engine wrote itself during document extraction. Counting them again would self-reinforce. */
const ENGINE_WRITTEN = new Set(['reference', 'learned', 'aadhaar_qr']);
const isEngineSuggestion = (v: ProfileValue | null) => !!v && (v.source === ENGINE_SOURCE || ENGINE_WRITTEN.has(v.addressSource || ''));

function evidenceForSource(source: string): EvidenceKind {
  if (source === 'manual') return 'operator_entered';
  if (source === ENGINE_SOURCE) return 'operator_accepted';
  // Client-supplied "aadhaar_qr" is not proof; only the server-side decode records that.
  if (source === 'aadhaar_qr') return 'operator_accepted';
  return 'document';
}

export interface ProfileChange {
  workspaceId: string;
  profileId: string;
  before: ProfileData;
  after: ProfileData;
}

/** Called after a profile save. Records evidence for learnable fields that changed. */
export async function learnFromProfile(db: Db, change: ProfileChange): Promise<void> {
  const input: AddressInput = {};
  for (const [field, keys] of Object.entries(PROFILE_KEYS) as [keyof AddressInput, string[]][]) {
    const v = profileValue(change.after, keys);
    if (v) input[field] = v.value;
  }

  const changed = LEARNED_KINDS.filter((kind) => {
    const a = profileValue(change.after, PROFILE_KEYS[kind]);
    const b = profileValue(change.before, PROFILE_KEYS[kind]);
    return !!a && (!b || a.value !== b.value || a.source !== b.source);
  });
  if (!changed.length) return;

  const resolved = await resolveAddress(db, { input });
  // Learning against a place we could not pin down would spread wrong facts.
  if (!resolved.scopeKey) return;
  const subject = subjectHash(change.profileId);

  for (const kind of changed) {
    const a = profileValue(change.after, PROFILE_KEYS[kind])!;
    const b = profileValue(change.before, PROFILE_KEYS[kind]);
    const ref = resolved.fields[kind];
    // The official data already answers this; nothing to learn.
    if (ref?.source === 'reference' && !ref.needsReview && valueKeyFor(kind, ref.value) === valueKeyFor(kind, a.value)) continue;

    const sameValue = !!b && valueKeyFor(kind, b.value) === valueKeyFor(kind, a.value);
    let evidence: EvidenceKind;
    if (b && isEngineSuggestion(b) && !sameValue) {
      await recordCorrection(db, kind, resolved.scopeKey, b.value);
      evidence = 'operator_corrected';
    } else if (ENGINE_WRITTEN.has(a.addressSource || '')) {
      // Saved straight from an extraction the engine filled. Only a signed QR is real evidence;
      // official and learned values came from our own tables.
      if (a.addressSource !== 'aadhaar_qr') continue;
      evidence = 'document';
    } else {
      evidence = evidenceForSource(a.source);
    }
    await recordEvidence(db, {
      kind, scopeKey: resolved.scopeKey, value: a.value,
      workspaceId: change.workspaceId, subject, evidence,
    });
  }
}
