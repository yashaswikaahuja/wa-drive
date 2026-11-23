-- Village search by name start (#367). A 3-letter prefix such as "man" matches about 7,000 of
-- the 680,000 LGD villages; ranking them through the trigram index reads every matching row
-- from the table, which on a cold disk took 1 to 2 seconds. This btree keeps the key, state and
-- district in the index, so the ranking step reads only index pages (an index-only scan after
-- VACUUM) and the table is read for the top rows only. Idempotent and additive.
CREATE INDEX IF NOT EXISTS idx_geo_villages_key_prefix
  ON geo_villages (village_key text_pattern_ops) INCLUDE (state_key, district_code, village_code);
