-- Address engine (#367): hamlets and local names of LGD villages. Geography only.
--
-- LGD lists revenue villages. Aadhaar cards and operators often name a hamlet (tola) instead,
-- for example "Charwara", a hamlet of Bikaipur (LGD 255133, Muhra, Gaya). A row here links that
-- name to its LGD village, so the resolver confirms it and fills sub-district and block.
-- The profile keeps the hamlet name as the village (operator decision); the LGD village is
-- shown beside it. Rows are added by employees or the owner, never learned automatically.
--
-- alias_key holds placeKey() from packages/backend-address/src/normalize.ts.

CREATE TABLE IF NOT EXISTS geo_village_aliases (
  id           bigserial PRIMARY KEY,
  alias_name   text NOT NULL,
  alias_key    text NOT NULL,
  village_code integer NOT NULL REFERENCES geo_villages(village_code) ON DELETE CASCADE,
  kind         text NOT NULL DEFAULT 'hamlet' CHECK (kind IN ('hamlet', 'local_name')),
  added_by     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alias_key, village_code)
);
CREATE INDEX IF NOT EXISTS idx_geo_village_aliases_key_trgm
  ON geo_village_aliases USING gin (alias_key gin_trgm_ops);

-- Confirmed by the operator of the cafe in Atri (Gaya). Skipped when LGD is not loaded yet.
INSERT INTO geo_village_aliases (alias_name, alias_key, village_code, kind, added_by)
SELECT 'Charwara', 'carvar', village_code, 'hamlet', 'owner'
  FROM geo_villages WHERE village_code = 255133
ON CONFLICT DO NOTHING;
