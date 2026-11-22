import { pool } from '../db-adapter.js';
import { ensureSemanticSchema } from './schema.js';
import { judgeMappingCandidates, type Judgment, type JudgmentOptions } from './judgment.js';
import { embedBatchWithRetry, embedWithRetry, toVectorLiteral, type Embedder } from './embedding.js';
import { upsertEmbedding } from './embedding-store.js';
import { semanticMetrics } from './metrics.js';
import { fieldSignature, fieldSourceText } from './text.js';

export type MappingType = 'profile_attribute' | 'option';

export interface FieldQuery {
  /** Mapping memory is never shared across workspaces. */
  workspaceId: string;
  label: string;
  sectionLabel?: string | null;
  inputType?: string | null;
  optionLabels?: string[];
  mappingType: MappingType;
  portalId?: string | null;
}

export type ResolvedMapping = Judgment & { path: 'exact' | 'semantic' };

const FAILURE_REJECT_THRESHOLD = 2;

/**
 * exact signature -> pgvector candidates -> judgment.
 * An action of 'fallback' means the caller must invoke the mapper AI.
 */
export async function resolveFieldMapping(
  input: FieldQuery,
  embedder: Embedder,
  options: ResolveOptions = {},
): Promise<ResolvedMapping> {
  await ensureSemanticSchema();
  semanticMetrics.count('mapping_resolutions');
  const exact = await exactLookup(input);
  if (exact) return exact;
  const queryVector = await embedWithRetry(embedder, fieldSourceText(input));
  return semanticLookup(input, queryVector, embedder, options);
}

export interface ResolveOptions {
  judgment?: JudgmentOptions;
  candidateLimit?: number;
}

export type BatchResolution =
  | ({ ok: true } & ResolvedMapping)
  | { ok: false; error: string };

/**
 * Batch form of resolveFieldMapping: exact lookups first, then one embedding
 * call for every miss. A field that fails (identity text, bad input) gets
 * ok:false and the caller sends it to the mapper AI; other fields still resolve.
 * An embedding or database failure rejects the whole call.
 */
export async function resolveFieldMappings(
  inputs: FieldQuery[],
  embedder: Embedder,
  options: ResolveOptions = {},
): Promise<BatchResolution[]> {
  await ensureSemanticSchema();
  const results: BatchResolution[] = new Array(inputs.length);
  const misses: { index: number; source: string }[] = [];

  for (let i = 0; i < inputs.length; i++) {
    semanticMetrics.count('mapping_resolutions');
    let source: string;
    try {
      source = fieldSourceText(inputs[i]);
    } catch (error) {
      results[i] = { ok: false, error: (error as Error).message };
      continue;
    }
    const exact = await exactLookup(inputs[i]);
    if (exact) results[i] = { ok: true, ...exact };
    else misses.push({ index: i, source });
  }

  if (misses.length) {
    const vectors = await embedBatchWithRetry(embedder, misses.map((m) => m.source));
    for (let j = 0; j < misses.length; j++) {
      const { index } = misses[j];
      results[index] = { ok: true, ...(await semanticLookup(inputs[index], vectors[j], embedder, options)) };
    }
  }
  return results;
}

async function exactLookup(input: FieldQuery): Promise<ResolvedMapping | null> {
  const signature = fieldSignature(input);
  const exact = await pool.query(
    `SELECT id, canonical_key, mapping_type, validation_state, success_count, failure_count
     FROM mapping_memory
     WHERE workspace_id = $1 AND mapping_type = $2 AND field_signature = $3
       AND validation_state = 'validated'
     LIMIT 1`,
    [input.workspaceId, input.mappingType, signature],
  );
  if (exact.rows[0]) {
    const row = exact.rows[0];
    semanticMetrics.count('mapping_exact_hits');
    semanticMetrics.count('mapping_reused');
    return {
      path: 'exact',
      action: 'reuse',
      reason: 'exact_signature',
      candidate: toCandidate(row, 1),
    };
  }
  return null;
}

async function semanticLookup(
  input: FieldQuery,
  queryVector: number[],
  embedder: Embedder,
  options: ResolveOptions,
): Promise<ResolvedMapping> {
  const started = Date.now();
  // The MATERIALIZED CTE applies workspace/model/dimension filters first, so
  // rows embedded by another model can never reach the vector comparison.
  const neighbors = await pool.query(
    `WITH scoped AS MATERIALIZED (
       SELECT m.id, m.canonical_key, m.mapping_type, m.validation_state,
              m.success_count, m.failure_count, e.embedding
       FROM semantic_embeddings e
       JOIN mapping_memory m ON m.id = e.subject_id
       WHERE e.namespace = 'field_mapping'
         AND e.workspace_id = $1 AND m.workspace_id = $1
         AND e.model_id = $2 AND e.model_version = $3 AND e.dimensions = $4
         AND m.mapping_type = $5
         AND m.validation_state <> 'rejected'
     )
     SELECT id, canonical_key, mapping_type, validation_state, success_count, failure_count,
            1 - (embedding <=> $6::vector) AS similarity
     FROM scoped
     ORDER BY embedding <=> $6::vector
     LIMIT $7`,
    [
      input.workspaceId, embedder.modelId, embedder.modelVersion, queryVector.length,
      input.mappingType, toVectorLiteral(queryVector), options.candidateLimit ?? 5,
    ],
  );
  semanticMetrics.observe('mapping_retrieval_latency_ms', Date.now() - started);

  const judgment = judgeMappingCandidates(
    neighbors.rows.map((row: any) => toCandidate(row, Number(row.similarity))),
    options.judgment,
  );
  if (judgment.action === 'reuse') {
    semanticMetrics.count('mapping_vector_hits');
    semanticMetrics.count('mapping_reused');
  } else {
    semanticMetrics.count('mapping_ai_fallbacks');
  }
  return { path: 'semantic', ...judgment };
}

function toCandidate(row: any, similarity: number) {
  return {
    id: row.id,
    canonicalKey: row.canonical_key,
    mappingType: row.mapping_type,
    validationState: row.validation_state,
    similarity,
    successCount: row.success_count,
    failureCount: row.failure_count,
  };
}

/**
 * Stores an AI-produced mapping as an unvalidated candidate. It is never
 * reused and gets no embedding until promoteMapping() runs after validation.
 */
export async function saveCandidateMapping(
  input: FieldQuery & { canonicalKey: string },
): Promise<string> {
  await ensureSemanticSchema();
  fieldSourceText({ ...input, canonicalKey: input.canonicalKey }); // identity-data guard
  const { rows } = await pool.query(
    `INSERT INTO mapping_memory
      (workspace_id, mapping_type, field_signature, label, section_label, input_type,
       option_labels, canonical_key, portal_id, validation_state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'candidate')
     ON CONFLICT (workspace_id, mapping_type, field_signature)
     DO UPDATE SET canonical_key = CASE
                     WHEN mapping_memory.validation_state = 'validated'
                       THEN mapping_memory.canonical_key ELSE EXCLUDED.canonical_key END,
                   updated_at = now()
     RETURNING id`,
    mappingParams(input),
  );
  return rows[0].id;
}

/** Call only after the mapping passed validation. Indexes it for retrieval. */
export async function promoteMapping(id: string, workspaceId: string, embedder: Embedder): Promise<boolean> {
  await ensureSemanticSchema();
  const { rows } = await pool.query(
    `UPDATE mapping_memory
     SET failure_count = CASE WHEN validation_state = 'rejected' THEN 0 ELSE failure_count END,
         validation_state = 'validated', updated_at = now()
     WHERE id = $1 AND workspace_id = $2
     RETURNING label, section_label, input_type, option_labels, canonical_key`,
    [id, workspaceId],
  );
  const row = rows[0];
  if (!row) return false;
  const source = fieldSourceText({
    label: row.label,
    sectionLabel: row.section_label,
    inputType: row.input_type,
    optionLabels: row.option_labels,
    canonicalKey: row.canonical_key,
  });
  await upsertEmbedding({
    namespace: 'field_mapping',
    subjectId: id,
    workspaceId,
    embedder,
    sourceText: source,
    vector: await embedWithRetry(embedder, source),
  });
  return true;
}

/** Saves an already-validated mapping (for example one confirmed by an operator). */
export async function saveValidatedMapping(
  input: FieldQuery & { canonicalKey: string },
  embedder: Embedder,
): Promise<string> {
  const id = await saveCandidateMapping(input);
  // saveCandidateMapping keeps an existing validated key. A validated save is
  // an explicit overwrite, so set it here.
  await pool.query(
    `UPDATE mapping_memory SET canonical_key = $3, updated_at = now()
     WHERE id = $1 AND workspace_id = $2`,
    [id, input.workspaceId, input.canonicalKey],
  );
  await promoteMapping(id, input.workspaceId, embedder);
  return id;
}

/**
 * Feedback from the fill/verify step. Repeated failures demote the mapping so
 * it stops being reused and the mapper AI is called again.
 */
export async function recordMappingOutcome(
  id: string,
  workspaceId: string,
  outcome: 'success' | 'failure',
  reused = true,
): Promise<{ validationState: string } | null> {
  await ensureSemanticSchema();
  if (outcome === 'failure' && reused) semanticMetrics.count('mapping_reuse_failures');
  const { rows } = outcome === 'success'
    ? await pool.query(
        `UPDATE mapping_memory
         SET success_count = success_count + 1, last_success_at = now(), updated_at = now()
         WHERE id = $1 AND workspace_id = $2 RETURNING validation_state`,
        [id, workspaceId],
      )
    : await pool.query(
        `UPDATE mapping_memory
         SET failure_count = failure_count + 1, last_failure_at = now(), updated_at = now(),
             validation_state = CASE
               WHEN failure_count + 1 >= $3 AND failure_count + 1 > success_count
                 THEN 'rejected' ELSE validation_state END
         WHERE id = $1 AND workspace_id = $2 RETURNING validation_state`,
        [id, workspaceId, FAILURE_REJECT_THRESHOLD],
      );
  return rows[0] ? { validationState: rows[0].validation_state } : null;
}

/**
 * Operator removed or replaced a taught mapping: stop reusing it. The row is
 * kept (rejected) for audit; a later saveValidatedMapping re-validates it.
 */
export async function rejectMapping(input: FieldQuery): Promise<number> {
  await ensureSemanticSchema();
  const { rowCount } = await pool.query(
    `UPDATE mapping_memory SET validation_state = 'rejected', updated_at = now()
     WHERE workspace_id = $1 AND mapping_type = $2 AND field_signature = $3`,
    [input.workspaceId, input.mappingType, fieldSignature(input)],
  );
  return rowCount ?? 0;
}

function mappingParams(input: FieldQuery & { canonicalKey: string }) {
  return [
    input.workspaceId, input.mappingType, fieldSignature(input), input.label,
    input.sectionLabel || null, input.inputType || null, input.optionLabels || [],
    input.canonicalKey, input.portalId || null,
  ];
}
