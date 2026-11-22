import { pool } from '../db-adapter.js';

/**
 * Copy of apps/extension-service/migrations/005_pgvector_semantic.sql.
 * Embedded because the service runs from a bundled dist/ without the
 * migrations folder. test/semantic.test.mjs fails if the two drift.
 */
export const SEMANTIC_SCHEMA_SQL = `-- Issue #367: pgvector semantic memory foundation.
-- Structured rows stay the source of truth. Embeddings are retrieval indexes only.
-- The embedding column is an unconstrained "vector", so the model (and its
-- dimension) can change. Queries filter by model_id, model_version and
-- dimensions before comparing vectors.
-- HNSW/IVFFlat indexes are intentionally omitted until data size and query
-- shape are measured. A fixed-dimension index needs a partial index per model.
--
-- Rollback: DROP TABLE the tables below. No pre-existing table is altered, and
-- the existing AI mapping path does not read any of them.

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- Field-mapping memory (per workspace, never shared across workspaces)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mapping_memory (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      text NOT NULL,
  mapping_type      text NOT NULL
                      CHECK (mapping_type IN ('profile_attribute','option')),
  field_signature   text NOT NULL,
  label             text NOT NULL,
  section_label     text,
  input_type        text,
  option_labels     text[] NOT NULL DEFAULT '{}',
  canonical_key     text NOT NULL,
  portal_id         text,
  -- candidate: produced by AI, not yet validated. Never reused.
  -- validated: validation passed. rejected: demoted after failed fills.
  validation_state  text NOT NULL DEFAULT 'candidate'
                      CHECK (validation_state IN ('candidate','validated','rejected')),
  success_count     integer NOT NULL DEFAULT 0,
  failure_count     integer NOT NULL DEFAULT 0,
  last_success_at   timestamptz,
  last_failure_at   timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mapping_memory_exact
  ON mapping_memory (workspace_id, mapping_type, field_signature);

CREATE INDEX IF NOT EXISTS idx_mapping_memory_portal
  ON mapping_memory (workspace_id, portal_id, validation_state);

-- ---------------------------------------------------------------------------
-- Address intelligence. Geographic components only, no identity data.
-- Entities are shared; evidence rows carry the workspace for audit.
-- Normalized columns are NOT NULL ('' means unknown) so one unique index
-- de-duplicates entities. Hierarchies are not assumed to nest.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS address_entities (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  village                 text,
  post_office             text,
  police_station          text,
  block                   text,
  sub_district            text,
  district                text,
  state                   text,
  pin_code                text,
  norm_village            text NOT NULL DEFAULT '',
  norm_post_office        text NOT NULL DEFAULT '',
  norm_police_station     text NOT NULL DEFAULT '',
  norm_block              text NOT NULL DEFAULT '',
  norm_sub_district       text NOT NULL DEFAULT '',
  norm_district           text NOT NULL DEFAULT '',
  norm_state              text NOT NULL DEFAULT '',
  norm_pin_code           text NOT NULL DEFAULT '',
  lifecycle               text NOT NULL DEFAULT 'candidate'
                            CHECK (lifecycle IN (
                              'candidate','repeated','document_corroborated','employee_verified'
                            )),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_address_entities_identity
  ON address_entities (
    norm_village, norm_post_office, norm_police_station, norm_block,
    norm_sub_district, norm_district, norm_state, norm_pin_code
  );

CREATE INDEX IF NOT EXISTS idx_address_pin
  ON address_entities (norm_pin_code, norm_district, norm_state);

-- Evidence is append-only. Do not collapse it into one score.
CREATE TABLE IF NOT EXISTS address_evidence (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_id      uuid NOT NULL REFERENCES address_entities(id) ON DELETE CASCADE,
  workspace_id    text NOT NULL,
  evidence_kind   text NOT NULL
                    CHECK (evidence_kind IN (
                      'operator_entry','application_print','employee_confirmation'
                    )),
  -- Distinct-profile counts use this id. Never store names or document numbers.
  profile_id      text,
  -- Required for employee_confirmation: the authorized employee.
  actor           text,
  -- Print id, document type, etc. Reference ids only, no document contents.
  provenance      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (evidence_kind <> 'employee_confirmation' OR actor IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_address_evidence_address
  ON address_evidence (address_id, evidence_kind);

CREATE INDEX IF NOT EXISTS idx_address_evidence_profile
  ON address_evidence (address_id, profile_id)
  WHERE profile_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS address_aliases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_id      uuid NOT NULL REFERENCES address_entities(id) ON DELETE CASCADE,
  component       text NOT NULL,
  alias           text NOT NULL,
  normalized      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (address_id, component, normalized)
);

-- Two entities that agree on PIN and village but disagree on another
-- component. Neither record is overwritten. Resolution is a separate action.
CREATE TABLE IF NOT EXISTS address_conflicts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_a       uuid NOT NULL REFERENCES address_entities(id) ON DELETE CASCADE,
  address_b       uuid NOT NULL REFERENCES address_entities(id) ON DELETE CASCADE,
  components      text[] NOT NULL,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolved_by     text,
  resolution      jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  CHECK (address_a < address_b),
  UNIQUE (address_a, address_b)
);

CREATE TABLE IF NOT EXISTS address_audit (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_id      uuid NOT NULL REFERENCES address_entities(id) ON DELETE CASCADE,
  action          text NOT NULL,
  actor           text,
  workspace_id    text,
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_address_audit_address
  ON address_audit (address_id, created_at);

-- ---------------------------------------------------------------------------
-- Embeddings (versioned by model and source text)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS semantic_embeddings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  namespace       text NOT NULL CHECK (namespace IN ('field_mapping','address')),
  subject_id      uuid NOT NULL,
  -- Required for field mappings. Shared address geography has none.
  workspace_id    text,
  model_id        text NOT NULL,
  model_version   text NOT NULL,
  dimensions      integer NOT NULL CHECK (dimensions > 0),
  source_text     text NOT NULL,
  source_hash     text NOT NULL,
  embedding       vector NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (namespace <> 'field_mapping' OR workspace_id IS NOT NULL),
  CHECK (vector_dims(embedding) = dimensions)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_embeddings_identity
  ON semantic_embeddings (namespace, subject_id, model_id, model_version);

CREATE INDEX IF NOT EXISTS idx_semantic_embeddings_scope
  ON semantic_embeddings (namespace, workspace_id, model_id, model_version, dimensions);
`;

let ready: Promise<void> | null = null;

/** Bootstrap #367 tables. Safe to call more than once. */
export function ensureSemanticSchema(): Promise<void> {
  if (ready) return ready;
  ready = pool.query(SEMANTIC_SCHEMA_SQL).then(() => undefined).catch((error: Error) => {
    ready = null;
    throw error;
  });
  return ready;
}
