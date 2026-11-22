import { pool } from '../db-adapter.js';
import { ensureSemanticSchema } from './schema.js';
import { embedBatchWithRetry, isStale, toVectorLiteral, type Embedder, type RetryOptions } from './embedding.js';
import { addressSourceText, fieldSourceText, sourceHash } from './text.js';

export type EmbeddingNamespace = 'field_mapping' | 'address';

/** Idempotent. Re-running with the same model/version and source text rewrites one row. */
export async function upsertEmbedding(input: {
  namespace: EmbeddingNamespace;
  subjectId: string;
  workspaceId: string | null;
  embedder: Embedder;
  sourceText: string;
  vector: number[];
}): Promise<void> {
  if (input.namespace === 'field_mapping' && !input.workspaceId) {
    throw new Error('field mapping embeddings require a workspace');
  }
  if (input.namespace === 'address' && input.workspaceId) {
    throw new Error('shared address embeddings must not carry a workspace id');
  }
  await pool.query(
    `INSERT INTO semantic_embeddings
      (namespace, subject_id, workspace_id, model_id, model_version, dimensions,
       source_text, source_hash, embedding)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::vector)
     ON CONFLICT (namespace, subject_id, model_id, model_version)
     DO UPDATE SET source_text = EXCLUDED.source_text,
                   source_hash = EXCLUDED.source_hash,
                   embedding = EXCLUDED.embedding,
                   dimensions = EXCLUDED.dimensions,
                   updated_at = now()`,
    [
      input.namespace, input.subjectId, input.workspaceId,
      input.embedder.modelId, input.embedder.modelVersion, input.vector.length,
      input.sourceText, sourceHash(input.sourceText), toVectorLiteral(input.vector),
    ],
  );
}

export interface BackfillResult {
  scanned: number;
  rebuilt: number;
  failed: number;
}

/**
 * Rebuilds embeddings that are missing for the current model/version or whose
 * source text changed. Safe to re-run. Old-model rows are left in place, so a
 * rollback to the previous model needs no re-embedding.
 */
export async function backfillEmbeddings(
  embedder: Embedder,
  namespace: EmbeddingNamespace,
  options: { batchSize?: number; limit?: number } & RetryOptions = {},
): Promise<BackfillResult> {
  await ensureSemanticSchema();
  const batchSize = Math.max(1, options.batchSize ?? 32);
  const limit = Math.max(1, options.limit ?? 1000);
  const result: BackfillResult = { scanned: 0, rebuilt: 0, failed: 0 };

  const subjects = namespace === 'field_mapping'
    ? await pool.query(
        `SELECT m.id, m.workspace_id, m.label, m.section_label, m.input_type,
                m.option_labels, m.canonical_key, e.source_hash
         FROM mapping_memory m
         LEFT JOIN semantic_embeddings e
           ON e.namespace = 'field_mapping' AND e.subject_id = m.id
          AND e.model_id = $1 AND e.model_version = $2
         WHERE m.validation_state = 'validated'
         ORDER BY m.updated_at DESC LIMIT $3`,
        [embedder.modelId, embedder.modelVersion, limit],
      )
    : await pool.query(
        `SELECT a.*, e.source_hash
         FROM address_entities a
         LEFT JOIN semantic_embeddings e
           ON e.namespace = 'address' AND e.subject_id = a.id
          AND e.model_id = $1 AND e.model_version = $2
         ORDER BY a.updated_at DESC LIMIT $3`,
        [embedder.modelId, embedder.modelVersion, limit],
      );

  const pending: { id: string; workspaceId: string | null; text: string }[] = [];
  for (const row of subjects.rows) {
    result.scanned++;
    let text: string;
    try {
      text = namespace === 'field_mapping'
        ? fieldSourceText({
            label: row.label,
            sectionLabel: row.section_label,
            inputType: row.input_type,
            optionLabels: row.option_labels,
            canonicalKey: row.canonical_key,
          })
        : addressSourceText(row);
    } catch {
      result.failed++;
      continue;
    }
    if (text && isStale(row.source_hash ? { source_hash: row.source_hash } : undefined, text)) {
      pending.push({ id: row.id, workspaceId: namespace === 'field_mapping' ? row.workspace_id : null, text });
    }
  }

  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    try {
      const vectors = await embedBatchWithRetry(embedder, batch.map((b) => b.text), options);
      for (let j = 0; j < batch.length; j++) {
        await upsertEmbedding({
          namespace,
          subjectId: batch[j].id,
          workspaceId: batch[j].workspaceId,
          embedder,
          sourceText: batch[j].text,
          vector: vectors[j],
        });
        result.rebuilt++;
      }
    } catch {
      result.failed += batch.length;
    }
  }
  return result;
}
