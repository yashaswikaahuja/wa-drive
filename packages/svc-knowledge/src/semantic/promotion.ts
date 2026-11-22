import { getSemanticMemory, type SemanticMemoryConfig } from './openrouter-embedder.js';
import { recordMappingOutcome, saveValidatedMapping } from './mapping-store.js';

/**
 * Plan steps built from a semantic-memory hit carry this prefix in
 * knowledgeRecordId, so fill feedback reaches mapping_memory instead of the
 * knowledge store.
 */
export const SEMANTIC_RECORD_PREFIX = 'semantic:';

export function semanticRecordId(memoryId: string): string {
  return SEMANTIC_RECORD_PREFIX + memoryId;
}

export function parseSemanticRecordId(recordId: unknown): string | null {
  if (typeof recordId !== 'string' || !recordId.startsWith(SEMANTIC_RECORD_PREFIX)) return null;
  const id = recordId.slice(SEMANTIC_RECORD_PREFIX.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** Field context the mapper stores on draft records for later promotion. */
export interface FieldContext {
  label?: string | null;
  section?: string | null;
  input_type?: string | null;
  option_labels?: string[] | null;
}

/**
 * Copies a knowledge record that just became active/validated into semantic
 * mapping memory. No-op unless semantic memory is enabled.
 */
export async function rememberPromotedMapping(
  record: any,
  workspaceId: string,
  config: SemanticMemoryConfig = getSemanticMemory(),
): Promise<string | null> {
  if (!config.enabled || !config.embedder || !workspaceId) return null;
  if (!record || record.kind !== 'field_mapping') return null;
  if (!['active', 'validated'].includes(record.status)) return null;
  const payload = record.payload || {};
  const context: FieldContext = payload.field_context || {};
  const label = context.label || payload.field_label;
  if (!label || !payload.profile_key) return null;
  return saveValidatedMapping(
    {
      workspaceId,
      label,
      sectionLabel: context.section || null,
      inputType: context.input_type || null,
      optionLabels: Array.isArray(context.option_labels) ? context.option_labels : [],
      mappingType: 'profile_attribute',
      portalId: record.scope?.portal_id || null,
      canonicalKey: payload.profile_key,
    },
    config.embedder,
  );
}

/** Fill feedback for a step whose mapping came from semantic memory. */
export async function recordSemanticOutcome(
  recordId: string,
  workspaceId: string,
  outcome: 'success' | 'failure',
): Promise<{ validationState: string } | null> {
  const id = parseSemanticRecordId(recordId);
  if (!id || !workspaceId) return null;
  return recordMappingOutcome(id, workspaceId, outcome, true);
}
