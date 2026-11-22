// Avoid `export *` collisions between knowledge-store / scope-resolver / validation-engine.
export {
  ensureKnowledgeSchema,
  validateRecord,
  create,
  getById,
  getByLineage,
  update,
  deprecate,
  remove,
  query,
  resolve,
} from './knowledge-store.js';
export * from './knowledge-versioning.js';
export * from './validation-engine.js';
export {
  resolveOne,
  resolveAll,
  resolveWithInheritance,
  rankCandidates,
  computeInheritance,
  buildReason,
  SCOPE_PRIORITY,
  STATUS_PRIORITY,
} from './scope-resolver.js';
export * from './mapping-observations.js';
export { ensureSemanticSchema } from './semantic/schema.js';
export { judgeMappingCandidates } from './semantic/judgment.js';
export {
  fieldSignature,
  fieldSourceText,
  addressSourceText,
  cosineSimilarity,
  assertNoIdentityText,
} from './semantic/text.js';
export * from './semantic/store.js';
export { semanticMetrics } from './semantic/metrics.js';
export { deriveLifecycle, normalizeAddressParts, differingComponents } from './semantic/address.js';
export type { Embedder } from './semantic/embedding.js';
export {
  createOpenRouterEmbedder,
  semanticMemoryFromEnv,
  getSemanticMemory,
  _setSemanticMemory,
  DEFAULT_EMBEDDING_MODEL,
} from './semantic/openrouter-embedder.js';
export type { SemanticMemoryConfig } from './semantic/openrouter-embedder.js';
export {
  SEMANTIC_RECORD_PREFIX,
  semanticRecordId,
  parseSemanticRecordId,
  rememberPromotedMapping,
  recordSemanticOutcome,
  rememberTaughtMapping,
  forgetTaughtMapping,
  taughtFieldQuery,
} from './semantic/promotion.js';
export type { FieldContext, TaughtField } from './semantic/promotion.js';
export { setPool } from './db-adapter.js';
export { setStoreAdapter } from './store-adapter.js';
export * as knowledgeStore from './knowledge-store.js';
export * as knowledgeVersioning from './knowledge-versioning.js';
export * as validationEngine from './validation-engine.js';
export * as scopeResolver from './scope-resolver.js';
export * as mappingObservations from './mapping-observations.js';
