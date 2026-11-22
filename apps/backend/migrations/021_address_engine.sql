-- Address engine (#367). Geography only: no names, phone numbers or document numbers.
--
-- Layer 1: official reference data, imported by packages/backend-address/scripts.
--   geo_post_offices  India Post All India Pincode Directory (data.gov.in, GODL-India)
--   geo_villages      Local Government Directory villages (lgdirectory.gov.in, GODL-India)
-- Layer 3: facts the official data lacks (police station per village, local spellings),
--   learned from operators and confirmed by employees. Conflicting values are kept side
--   by side; nothing is overwritten.
--
-- The *_key columns hold placeKey() from packages/backend-address/src/normalize.ts.
-- Re-run the import scripts if that function changes.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS geo_post_offices (
  id            bigserial PRIMARY KEY,
  office_name   text NOT NULL,
  office_key    text NOT NULL,
  office_type   text,
  delivery      text,
  pincode       char(6) NOT NULL,
  division_name text,
  region_name   text,
  circle_name   text,
  district_name text NOT NULL,
  district_key  text NOT NULL,
  state_name    text NOT NULL,
  state_key     text NOT NULL,
  latitude      double precision,
  longitude     double precision,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pincode, office_key)
);
CREATE INDEX IF NOT EXISTS idx_geo_post_offices_pincode ON geo_post_offices (pincode);
CREATE INDEX IF NOT EXISTS idx_geo_post_offices_district ON geo_post_offices (state_key, district_key);
CREATE INDEX IF NOT EXISTS idx_geo_post_offices_office_trgm
  ON geo_post_offices USING gin (office_key gin_trgm_ops);

CREATE TABLE IF NOT EXISTS geo_villages (
  village_code       integer PRIMARY KEY,
  village_name       text NOT NULL,
  village_name_local text,
  village_key        text NOT NULL,
  subdistrict_code   integer,
  subdistrict_name   text,
  block_code         integer,
  block_name         text,
  district_code      integer NOT NULL,
  district_name      text NOT NULL,
  district_key       text NOT NULL,
  state_code         integer NOT NULL,
  state_name         text NOT NULL,
  state_key          text NOT NULL,
  census2011_code    text,
  imported_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_geo_villages_district ON geo_villages (district_key, state_key);
CREATE INDEX IF NOT EXISTS idx_geo_villages_district_code ON geo_villages (district_code);
CREATE INDEX IF NOT EXISTS idx_geo_villages_key_trgm
  ON geo_villages USING gin (village_key gin_trgm_ops);

-- Distinct districts from geo_villages, rebuilt by the village import. Small enough to
-- fuzzy-match without an index, and it bridges India Post and LGD district spellings.
CREATE TABLE IF NOT EXISTS geo_districts (
  district_code integer PRIMARY KEY,
  district_name text NOT NULL,
  district_key  text NOT NULL,
  state_code    integer NOT NULL,
  state_name    text NOT NULL,
  state_key     text NOT NULL
);

-- One row per (kind, place, value). Two rows with the same kind and scope are a conflict.
--   scope_key  'v:<LGD village code>' when the village resolved, otherwise
--              'k:<state_key>|<district_key>|<village_key>'.
CREATE TABLE IF NOT EXISTS address_facts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fact_kind        text NOT NULL CHECK (fact_kind IN ('police_station', 'post_office', 'block')),
  scope_key        text NOT NULL,
  value            text NOT NULL,
  value_key        text NOT NULL,
  status           text NOT NULL DEFAULT 'candidate'
                     CHECK (status IN ('candidate', 'trusted', 'verified', 'rejected')),
  support_count    integer NOT NULL DEFAULT 0,
  workspace_count  integer NOT NULL DEFAULT 0,
  correction_count integer NOT NULL DEFAULT 0,
  verified_by      text,
  verified_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fact_kind, scope_key, value_key)
);
CREATE INDEX IF NOT EXISTS idx_address_facts_scope ON address_facts (fact_kind, scope_key);
CREATE INDEX IF NOT EXISTS idx_address_facts_review ON address_facts (status, updated_at DESC);

-- subject_hash is sha256 of the profile id, so one customer counts once per evidence kind
-- and the shared table holds no link back to a person. Employee rows have no workspace.
CREATE TABLE IF NOT EXISTS address_fact_evidence (
  id            bigserial PRIMARY KEY,
  fact_id       uuid NOT NULL REFERENCES address_facts(id) ON DELETE CASCADE,
  workspace_id  uuid,
  subject_hash  text NOT NULL,
  evidence_kind text NOT NULL CHECK (evidence_kind IN (
                  'operator_entered', 'operator_accepted', 'operator_corrected',
                  'document', 'aadhaar_qr', 'employee_verified', 'employee_rejected')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (fact_id, workspace_id, subject_hash, evidence_kind)
);
CREATE INDEX IF NOT EXISTS idx_address_fact_evidence_fact ON address_fact_evidence (fact_id);
