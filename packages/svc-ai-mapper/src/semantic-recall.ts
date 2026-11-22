// Semantic memory step that runs before the mapper AI (#367).
//
// exact signature -> pgvector neighbours -> judgment. Fields the memory can
// answer become candidate mappings; everything else still goes to the AI.
// Any memory failure (no pgvector, embedding API down) falls back to the AI
// for every field, so the existing path keeps working.

import { classifyField, isEligibleForFill } from '@cybercontrol/svc-fill-planner';
import {
  getSemanticMemory,
  resolveFieldMappings,
  semanticRecordId,
  type SemanticMemoryConfig,
} from '@cybercontrol/svc-knowledge';
import { optionLabels, resolveFieldType } from './field-type.js';

export interface RecallDiagnostics {
  enabled: boolean;
  looked_up: number;
  exact_hits: number;
  semantic_hits: number;
  fallbacks: number;
  fallback_reasons: Record<string, number>;
  latencyMs: number;
  error?: string;
}

export interface RecallResult {
  hits: any[];
  /** Fields still needing the AI (includes ineligible ones, so the AI step reports them as excluded). */
  remaining: any[];
  diagnostics: RecallDiagnostics;
}

export interface RecallDeps {
  config?: SemanticMemoryConfig;
  resolve?: typeof resolveFieldMappings;
  log?: (message: string) => void;
}

function fieldLabel(field: any): string {
  return String(field.label || field.semantic_label || field.placeholder || '').trim();
}

export async function recallFromSemanticMemory(request: any, deps: RecallDeps = {}): Promise<RecallResult> {
  const started = Date.now();
  const config = deps.config ?? getSemanticMemory();
  const resolve = deps.resolve ?? resolveFieldMappings;
  const log = deps.log ?? ((m: string) => console.warn(m));
  const fields: any[] = request.fields || [];
  const scope = request.scope || {};
  const workspaceId = scope.organization_id || null;

  const diagnostics: RecallDiagnostics = {
    enabled: Boolean(config.enabled && config.embedder && workspaceId),
    looked_up: 0,
    exact_hits: 0,
    semantic_hits: 0,
    fallbacks: 0,
    fallback_reasons: {},
    latencyMs: 0,
  };
  const nothing = (): RecallResult => ({
    hits: [],
    remaining: fields,
    diagnostics: { ...diagnostics, latencyMs: Date.now() - started },
  });
  if (!diagnostics.enabled) return nothing();

  const lookups: { field: any; query: any }[] = [];
  for (const field of fields) {
    const label = fieldLabel(field);
    if (!field?.node_id || !label) continue;
    if (!isEligibleForFill(classifyField(field))) continue;
    lookups.push({
      field,
      query: {
        workspaceId,
        label,
        sectionLabel: field.group || field.section || null,
        inputType: resolveFieldType(field),
        optionLabels: optionLabels(field),
        mappingType: 'profile_attribute',
        portalId: scope.portal_id || null,
      },
    });
  }
  diagnostics.looked_up = lookups.length;
  if (!lookups.length) return nothing();

  let results;
  try {
    results = await resolve(
      lookups.map((l) => l.query),
      config.embedder!,
      { judgment: { minSimilarity: config.minSimilarity, minMargin: config.minMargin } },
    );
  } catch (error) {
    log(`[semantic-recall] memory lookup failed, using AI for all fields: ${(error as Error).message}`);
    return { ...nothing(), diagnostics: { ...diagnostics, latencyMs: Date.now() - started, error: (error as Error).message } };
  }

  const hits: any[] = [];
  const hitNodes = new Set<string>();
  results.forEach((result: any, i: number) => {
    const { field } = lookups[i];
    const reason = !result.ok ? 'invalid_field' : result.action === 'fallback' ? result.reason : null;
    if (reason) {
      diagnostics.fallbacks++;
      diagnostics.fallback_reasons[reason] = (diagnostics.fallback_reasons[reason] || 0) + 1;
      return;
    }
    const exact = result.path === 'exact';
    if (exact) diagnostics.exact_hits++;
    else diagnostics.semantic_hits++;
    const autoAccept = exact || config.autoAcceptSemantic;
    const similarity = Number(result.candidate.similarity);
    hits.push({
      node_id: field.node_id,
      profile_key: result.candidate.canonicalKey,
      semantic_key: null,
      transformation: 'direct',
      confidence: exact ? 1 : similarity,
      needsHumanConfirmation: !autoAccept,
      disposition: autoAccept ? 'auto_accept' : 'needs_confirmation',
      knowledgeRecordId: semanticRecordId(result.candidate.id),
      field_label: fieldLabel(field),
      source: 'semantic_memory',
      reasoning: exact
        ? 'semantic memory: exact field signature'
        : `semantic memory: similarity ${similarity.toFixed(3)} (${result.reason})`,
    });
    hitNodes.add(String(field.node_id));
  });

  return {
    hits,
    remaining: fields.filter((f) => !hitNodes.has(String(f?.node_id))),
    diagnostics: { ...diagnostics, latencyMs: Date.now() - started },
  };
}
