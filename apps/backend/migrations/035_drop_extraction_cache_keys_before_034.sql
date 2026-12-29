-- Drop the backup that migration 034 kept so its re-keying could be undone (#588). 034 ran on
-- 2026-12-29 and re-keyed 12 readings. The table holds normalised names, and its undo is no longer
-- needed 30 days on. Merge on or after 2027-01-28.
DROP TABLE IF EXISTS extraction_cache_keys_before_034;
