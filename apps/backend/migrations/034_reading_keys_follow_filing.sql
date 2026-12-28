-- Readings (extraction_cache) follow the filing, once for existing rows (backend-documents
-- reading-keys.ts does it from now on). A reading is found by phone + person key, and those had
-- drifted from drive_files.person_id: files moved by the operator, renamed people, documents read
-- after the operator filed them elsewhere, old readings without a key. About half of one cafe's
-- filed files (Dec 2026), so profiles, readiness and the extension's form filling missed them.
-- Only firm filings (person_source 'operator' or 'name'), never time pins.
--
-- Undo: the old and the new phone and key of every changed row are kept in
-- extraction_cache_keys_before_034. The undo restores only rows that still hold the values 034
-- wrote, so a later move or rename that re-keyed a row is kept:
--   UPDATE extraction_cache c SET phone = b.phone, person_key = b.person_key
--     FROM extraction_cache_keys_before_034 b
--    WHERE c.file_id = b.file_id AND c.workspace_id = b.workspace_id
--      AND c.phone IS NOT DISTINCT FROM b.new_phone AND c.person_key IS NOT DISTINCT FROM b.new_person_key;
-- Ids and keys only (a key is a normalised name, already in extraction_cache). Drop the backup
-- table 30 days after the deploy (a later migration); it is not needed after that.
CREATE TABLE IF NOT EXISTS extraction_cache_keys_before_034 (
  file_id TEXT NOT NULL,
  workspace_id UUID NOT NULL,
  phone TEXT,
  person_key TEXT,
  new_phone TEXT,
  new_person_key TEXT,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, file_id)
);

INSERT INTO extraction_cache_keys_before_034 (file_id, workspace_id, phone, person_key, new_phone, new_person_key)
SELECT c.file_id, c.workspace_id, c.phone, c.person_key, p.primary_contact_phone,
       regexp_replace(lower(coalesce(p.display_label, p.name, '')), '[^a-z\u0900-\u097F]', '', 'g')
  FROM extraction_cache c
  JOIN drive_files f ON f.id = c.file_id AND f.workspace_id = c.workspace_id
  JOIN profiles p ON p.id = f.person_id AND p.workspace_id = f.workspace_id
 WHERE f.person_source IN ('operator', 'name') AND p.deleted_at IS NULL
   AND (c.phone IS DISTINCT FROM p.primary_contact_phone
        OR c.person_key IS DISTINCT FROM regexp_replace(lower(coalesce(p.display_label, p.name, '')), '[^a-z\u0900-\u097F]', '', 'g'))
ON CONFLICT (workspace_id, file_id) DO NOTHING;

UPDATE extraction_cache c
   SET phone = p.primary_contact_phone,
       person_key = regexp_replace(lower(coalesce(p.display_label, p.name, '')), '[^a-z\u0900-\u097F]', '', 'g')
  FROM drive_files f JOIN profiles p ON p.id = f.person_id AND p.workspace_id = f.workspace_id
 WHERE c.file_id = f.id AND c.workspace_id = f.workspace_id
   AND f.person_source IN ('operator', 'name') AND p.deleted_at IS NULL
   AND (c.phone IS DISTINCT FROM p.primary_contact_phone
        OR c.person_key IS DISTINCT FROM regexp_replace(lower(coalesce(p.display_label, p.name, '')), '[^a-z\u0900-\u097F]', '', 'g'));
