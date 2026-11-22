import { getSemanticMemory, type SemanticMemoryConfig } from './openrouter-embedder.js';
import { recordMappingOutcome, rejectMapping, saveValidatedMapping, type FieldQuery } from './mapping-store.js';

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

/**
 * A field from the form_mappings document (what the admin page edits).
 * Shape: { label, type, options, ... } keyed by normalised label.
 */
export interface TaughtField {
  label?: string | null;
  type?: string | null;
  options?: unknown;
}

function taughtOptionLabels(options: unknown): string[] {
  if (!Array.isArray(options)) return []; // 'dynamic' or missing
  return options
    .map((o: any) => (o && typeof o === 'object' ? (o.label ?? o.text ?? o.value) : o))
    .filter((v: any) => v !== undefined && v !== null && String(v).trim() !== '')
    .map((v: any) => String(v));
}

/**
 * Same query /semantic-map builds for this field (sequentialFieldToPseudoNode
 * then semantic-recall), so an operator-taught mapping is an exact hit later.
 */
export function taughtFieldQuery(
  field: TaughtField,
  fallbackLabel: string,
  scope: { workspaceId: string; portalId?: string | null },
): FieldQuery {
  return {
    workspaceId: scope.workspaceId,
    label: String(field.label || fallbackLabel || '').trim(),
    sectionLabel: null,
    inputType: String(field.type || 'text').toLowerCase(),
    optionLabels: taughtOptionLabels(field.options),
    mappingType: 'profile_attribute',
    portalId: scope.portalId || null,
  };
}

/**
 * Operator set a profile key in the admin mappings page. That is an explicit
 * confirmation, so it goes straight into semantic memory as validated.
 * No-op when memory is disabled. Returns the memory id.
 */
export async function rememberTaughtMapping(
  field: TaughtField & { profileKey?: string | null },
  fallbackLabel: string,
  scope: { workspaceId: string; portalId?: string | null },
  config: SemanticMemoryConfig = getSemanticMemory(),
): Promise<string | null> {
  if (!config.enabled || !config.embedder || !scope.workspaceId || !field.profileKey) return null;
  const query = taughtFieldQuery(field, fallbackLabel, scope);
  if (!query.label) return null;
  return saveValidatedMapping({ ...query, canonicalKey: field.profileKey }, config.embedder);
}

/** Operator removed or cleared a taught mapping: stop reusing it. */
export async function forgetTaughtMapping(
  field: TaughtField,
  fallbackLabel: string,
  scope: { workspaceId: string; portalId?: string | null },
  config: SemanticMemoryConfig = getSemanticMemory(),
): Promise<number> {
  if (!config.enabled || !scope.workspaceId) return 0;
  const query = taughtFieldQuery(field, fallbackLabel, scope);
  if (!query.label) return 0;
  return rejectMapping(query);
}
