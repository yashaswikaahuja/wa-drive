import { pool } from '../db-adapter.js';
import { ensureSemanticSchema } from './schema.js';
import {
  ADDRESS_KEYS,
  buildSuggestionFields,
  deriveLifecycle,
  differingComponents,
  normalizeAddressParts,
  rankScore,
  type AddressKey,
  type AddressLifecycle,
  type AddressParts,
  type AddressSuggestion,
  type EvidenceCounts,
} from './address.js';
import { embedWithRetry, toVectorLiteral, type Embedder } from './embedding.js';
import { upsertEmbedding } from './embedding-store.js';
import { semanticMetrics } from './metrics.js';
import { addressSourceText, assertNoIdentityText } from './text.js';

export type AddressEvidenceKind = 'operator_entry' | 'application_print' | 'employee_confirmation';

export interface CaptureAddressInput {
  workspaceId: string;
  /** Required for operator_entry so repeats are counted per distinct profile. */
  profileId?: string | null;
  parts: AddressParts;
  evidenceKind?: AddressEvidenceKind;
  /** Authorized employee. Required for employee_confirmation. */
  actor?: string | null;
  /** Reference ids only (print id, document type). Never document contents. */
  provenance?: Record<string, unknown>;
}

export interface CaptureAddressResult {
  id: string;
  lifecycle: AddressLifecycle;
  created: boolean;
  conflictIds: string[];
}

const MIN_AMBIGUITY_GAP = 0.05;

/**
 * Records one piece of evidence for an address. A new combination of
 * components becomes a candidate. An existing one only gains evidence, and an
 * existing record is never overwritten.
 */
export async function captureAddress(
  input: CaptureAddressInput,
  embedder?: Embedder,
): Promise<CaptureAddressResult> {
  await ensureSemanticSchema();
  const kind = input.evidenceKind ?? 'operator_entry';
  if (kind === 'employee_confirmation' && !input.actor) {
    throw new Error('employee confirmation requires the confirming employee');
  }
  for (const key of ADDRESS_KEYS) {
    const raw = input.parts[key];
    if (raw) assertNoIdentityText(String(raw), key);
  }
  const provenance = input.provenance ?? {};
  assertNoIdentityText(JSON.stringify(provenance), 'provenance');

  const norm = normalizeAddressParts(input.parts);
  if (!ADDRESS_KEYS.some((key) => norm[key])) throw new Error('address has no components');

  const { rows } = await pool.query(
    `INSERT INTO address_entities (
       village, post_office, police_station, block, sub_district, district, state, pin_code,
       norm_village, norm_post_office, norm_police_station, norm_block, norm_sub_district,
       norm_district, norm_state, norm_pin_code
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (norm_village, norm_post_office, norm_police_station, norm_block,
                  norm_sub_district, norm_district, norm_state, norm_pin_code)
     DO UPDATE SET updated_at = now()
     RETURNING id, lifecycle, (xmax = 0) AS created`,
    [
      ...ADDRESS_KEYS.map((key) => input.parts[key] ? String(input.parts[key]).trim() : null),
      ...ADDRESS_KEYS.map((key) => norm[key]),
    ],
  );
  const { id, created } = rows[0];

  await pool.query(
    `INSERT INTO address_evidence
       (address_id, workspace_id, evidence_kind, profile_id, actor, provenance)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [id, input.workspaceId, kind, input.profileId || null, input.actor || null, JSON.stringify(provenance)],
  );
  if (created) {
    await audit(id, 'created', input.actor, input.workspaceId, { components: ADDRESS_KEYS.filter((k) => norm[k]) });
  }

  const lifecycle = await refreshLifecycle(id, input.workspaceId, input.actor);
  const conflictIds = created ? await detectConflicts(id, norm, input.workspaceId) : [];

  if (created && embedder) {
    const source = addressSourceText(input.parts);
    if (source) {
      await upsertEmbedding({
        namespace: 'address',
        subjectId: id,
        workspaceId: null,
        embedder,
        sourceText: source,
        vector: await embedWithRetry(embedder, source),
      });
    }
  }
  return { id, lifecycle, created: Boolean(created), conflictIds };
}

/** Direct employee verification. Does not require the earlier stages. */
export async function verifyAddress(input: {
  addressId: string;
  workspaceId: string;
  actor: string;
  provenance?: Record<string, unknown>;
}): Promise<AddressLifecycle> {
  await ensureSemanticSchema();
  if (!input.actor) throw new Error('employee verification requires the confirming employee');
  const found = await pool.query('SELECT id FROM address_entities WHERE id = $1', [input.addressId]);
  if (!found.rows[0]) throw new Error('address not found');
  assertNoIdentityText(JSON.stringify(input.provenance ?? {}), 'provenance');
  await pool.query(
    `INSERT INTO address_evidence (address_id, workspace_id, evidence_kind, actor, provenance)
     VALUES ($1,$2,'employee_confirmation',$3,$4::jsonb)`,
    [input.addressId, input.workspaceId, input.actor, JSON.stringify(input.provenance ?? {})],
  );
  return refreshLifecycle(input.addressId, input.workspaceId, input.actor);
}

export async function resolveAddressConflict(input: {
  conflictId: string;
  actor: string;
  workspaceId: string;
  resolution: Record<string, unknown>;
}): Promise<boolean> {
  await ensureSemanticSchema();
  if (!input.actor) throw new Error('conflict resolution requires the resolving employee');
  const { rows } = await pool.query(
    `UPDATE address_conflicts
     SET status = 'resolved', resolved_by = $2, resolution = $3::jsonb, resolved_at = now()
     WHERE id = $1 AND status = 'open'
     RETURNING address_a, address_b`,
    [input.conflictId, input.actor, JSON.stringify(input.resolution)],
  );
  if (!rows[0]) return false;
  for (const addressId of [rows[0].address_a, rows[0].address_b]) {
    await audit(addressId, 'conflict_resolved', input.actor, input.workspaceId, {
      conflictId: input.conflictId,
      resolution: input.resolution,
    });
  }
  return true;
}

export async function listOpenAddressConflicts(limit = 50) {
  await ensureSemanticSchema();
  const { rows } = await pool.query(
    `SELECT id, address_a, address_b, components, created_at
     FROM address_conflicts WHERE status = 'open' ORDER BY created_at LIMIT $1`,
    [limit],
  );
  return rows;
}

export interface SuggestResult {
  suggestions: AddressSuggestion[];
  /** True when the top suggestions are too close to pick one automatically. */
  ambiguous: boolean;
}

/**
 * Partial address -> ranked suggestions from CyberControl's own data.
 * Exact structured filters run first. Vector search only fills the remainder,
 * and stays inside the PIN (or district/state) when the operator gave one.
 */
export async function suggestAddresses(
  input: { parts: AddressParts; limit?: number },
  embedder?: Embedder,
): Promise<SuggestResult> {
  await ensureSemanticSchema();
  semanticMetrics.count('address_suggestion_requests');
  const limit = Math.min(Math.max(1, input.limit ?? 5), 20);
  const query = normalizeAddressParts(input.parts);
  const provided = ADDRESS_KEYS.filter((key) => query[key]);
  if (!provided.length) return { suggestions: [], ambiguous: false };

  const found = new Map<string, { row: any; similarity: number; matchedBy: 'exact' | 'semantic' }>();

  const where = provided.map((key, i) => `norm_${key} = $${i + 1}`).join(' AND ');
  const exact = await pool.query(
    `SELECT * FROM address_entities WHERE ${where} LIMIT $${provided.length + 1}`,
    [...provided.map((key) => query[key]), limit],
  );
  for (const row of exact.rows) found.set(row.id, { row, similarity: 1, matchedBy: 'exact' });

  if (embedder && found.size < limit) {
    const scope: AddressKey[] = query.pin_code
      ? ['pin_code']
      : (['district', 'state'] as AddressKey[]).filter((key) => query[key]);
    const scopeSql = scope.map((key, i) => ` AND a.norm_${key} = $${i + 5}`).join('');
    const source = addressSourceText(input.parts);
    const vector = await embedWithRetry(embedder, source);
    const started = Date.now();
    const near = await pool.query(
      `WITH scoped AS MATERIALIZED (
         SELECT a.*, e.embedding
         FROM semantic_embeddings e
         JOIN address_entities a ON a.id = e.subject_id
         WHERE e.namespace = 'address'
           AND e.model_id = $1 AND e.model_version = $2 AND e.dimensions = $3${scopeSql}
       )
       SELECT scoped.*, 1 - (embedding <=> $4::vector) AS similarity
       FROM scoped ORDER BY embedding <=> $4::vector LIMIT ${limit}`,
      [embedder.modelId, embedder.modelVersion, vector.length, toVectorLiteral(vector), ...scope.map((key) => query[key])],
    );
    semanticMetrics.observe('address_retrieval_latency_ms', Date.now() - started);
    for (const row of near.rows) {
      if (!found.has(row.id)) found.set(row.id, { row, similarity: Number(row.similarity), matchedBy: 'semantic' });
    }
  }
  if (!found.size) return { suggestions: [], ambiguous: false };

  const ids = [...found.keys()];
  const evidence = await loadEvidence(ids);
  const conflicted = await loadConflicted(ids);

  const suggestions: AddressSuggestion[] = [...found.values()].map(({ row, similarity, matchedBy }) => {
    const counts = evidence.get(row.id) ?? { distinctProfiles: 0, applicationPrints: 0, employeeConfirmations: 0 };
    const lifecycle: AddressLifecycle = row.lifecycle;
    const openConflict = conflicted.has(row.id);
    return {
      addressId: row.id,
      lifecycle,
      score: rankScore(similarity, lifecycle, openConflict),
      matchedBy,
      evidence: counts,
      openConflict,
      fields: buildSuggestionFields(row, query, lifecycle, counts, openConflict),
    };
  }).sort((a, b) => b.score - a.score).slice(0, limit);

  const ambiguous = suggestions.length > 1
    && suggestions[0].score - suggestions[1].score < MIN_AMBIGUITY_GAP;
  if (ambiguous) {
    for (const suggestion of suggestions) {
      for (const field of Object.values(suggestion.fields)) {
        if (field && field.support !== 'operator_supplied') field.needsConfirmation = true;
      }
    }
  }
  return { suggestions, ambiguous };
}

/** Feedback for the acceptance/correction metrics. */
export function recordSuggestionOutcome(outcome: 'accepted' | 'corrected'): void {
  semanticMetrics.count(outcome === 'accepted' ? 'address_suggestions_accepted' : 'address_suggestions_corrected');
}

async function loadEvidence(ids: string[]): Promise<Map<string, EvidenceCounts>> {
  const { rows } = await pool.query(
    `SELECT address_id,
            count(DISTINCT workspace_id || ':' || profile_id)
              FILTER (WHERE evidence_kind = 'operator_entry' AND profile_id IS NOT NULL) AS profiles,
            count(*) FILTER (WHERE evidence_kind = 'application_print') AS prints,
            count(*) FILTER (WHERE evidence_kind = 'employee_confirmation') AS employees
     FROM address_evidence WHERE address_id = ANY($1::uuid[]) GROUP BY address_id`,
    [ids],
  );
  return new Map(rows.map((r: any) => [r.address_id, {
    distinctProfiles: Number(r.profiles),
    applicationPrints: Number(r.prints),
    employeeConfirmations: Number(r.employees),
  }]));
}

async function loadConflicted(ids: string[]): Promise<Set<string>> {
  const { rows } = await pool.query(
    `SELECT address_a, address_b FROM address_conflicts
     WHERE status = 'open' AND (address_a = ANY($1::uuid[]) OR address_b = ANY($1::uuid[]))`,
    [ids],
  );
  return new Set(rows.flatMap((r: any) => [r.address_a, r.address_b]));
}

async function refreshLifecycle(addressId: string, workspaceId: string, actor?: string | null): Promise<AddressLifecycle> {
  const counts = (await loadEvidence([addressId])).get(addressId)
    ?? { distinctProfiles: 0, applicationPrints: 0, employeeConfirmations: 0 };
  const next = deriveLifecycle(counts);
  const current = await pool.query('SELECT lifecycle FROM address_entities WHERE id = $1', [addressId]);
  const previous = current.rows[0]?.lifecycle;
  if (previous !== next) {
    await pool.query('UPDATE address_entities SET lifecycle = $2, updated_at = now() WHERE id = $1', [addressId, next]);
    await audit(addressId, 'lifecycle_changed', actor, workspaceId, { from: previous, to: next, evidence: counts });
  }
  return next;
}

/** Flags records sharing PIN and village but disagreeing on another component. */
async function detectConflicts(addressId: string, norm: Record<AddressKey, string>, workspaceId: string): Promise<string[]> {
  if (!norm.pin_code || !norm.village) return [];
  const { rows } = await pool.query(
    `SELECT * FROM address_entities
     WHERE id <> $1 AND norm_pin_code = $2 AND norm_village = $3`,
    [addressId, norm.pin_code, norm.village],
  );
  const ids: string[] = [];
  for (const other of rows) {
    const otherNorm = Object.fromEntries(ADDRESS_KEYS.map((key) => [key, other[`norm_${key}`]])) as Record<AddressKey, string>;
    const components = differingComponents(norm, otherNorm);
    if (!components.length) continue;
    const [a, b] = addressId < other.id ? [addressId, other.id] : [other.id, addressId];
    const res = await pool.query(
      `INSERT INTO address_conflicts (address_a, address_b, components)
       VALUES ($1,$2,$3) ON CONFLICT (address_a, address_b) DO NOTHING RETURNING id`,
      [a, b, components],
    );
    if (res.rows[0]) {
      ids.push(res.rows[0].id);
      await audit(addressId, 'conflict_opened', null, workspaceId, { conflictId: res.rows[0].id, components });
    }
  }
  return ids;
}

async function audit(
  addressId: string,
  action: string,
  actor: string | null | undefined,
  workspaceId: string | null,
  details: Record<string, unknown>,
) {
  await pool.query(
    `INSERT INTO address_audit (address_id, action, actor, workspace_id, details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [addressId, action, actor || null, workspaceId, JSON.stringify(details)],
  );
}
