-- Which person (profiles row) each received file belongs to, for per-person folders.
--
-- The files stay in Google Drive; these columns only link a drive_files row to a profile of the
-- same phone. person_source says how the link was made:
--   name         the document's extracted name matched (or created) that person
--   nearby       no name on the file; the only person whose named document arrived within 30 min
--   only_person  no name on the file; the phone has exactly one person
--   operator     moved by hand, or held Unsorted (person_id NULL) after its person was deleted;
--                never changed automatically
-- NULL person_id = "Unsorted". person_checked_at marks files the filing step has looked at (the
-- slow backfill picks rows where it is NULL).
ALTER TABLE drive_files ADD COLUMN IF NOT EXISTS person_id UUID REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE drive_files ADD COLUMN IF NOT EXISTS person_source TEXT;
ALTER TABLE drive_files ADD COLUMN IF NOT EXISTS person_checked_at TIMESTAMPTZ;
-- Backfill tries per file: failing rows sink behind the rest and stop after 5 (no starvation).
ALTER TABLE drive_files ADD COLUMN IF NOT EXISTS person_filing_attempts SMALLINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'drive_files_person_source_check') THEN
    ALTER TABLE drive_files ADD CONSTRAINT drive_files_person_source_check
      CHECK (person_source IS NULL OR person_source IN ('name', 'nearby', 'only_person', 'operator'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_drive_files_person ON drive_files (workspace_id, person_id);
CREATE INDEX IF NOT EXISTS idx_drive_files_person_unchecked ON drive_files (person_filing_attempts, uploaded_at DESC)
  WHERE person_checked_at IS NULL;
