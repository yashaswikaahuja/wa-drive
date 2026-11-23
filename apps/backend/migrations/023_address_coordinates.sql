-- Address coordinates (#367): rank place suggestions by distance from the cafe
-- (workspaces.lat/lng, migration 010).
--
-- geo_post_offices.latitude/longitude stay exactly as imported from India Post (raw, often
-- missing or wrong). The place_* columns below are derived from that raw data by
-- packages/backend-address/scripts/build-coordinates.mjs and are rebuilt from scratch on every
-- run, so a rerun never builds on its own earlier output.
--
-- place_coord says where a point came from:
--   'office'      the office's own point (post offices), or the point of the one office that
--                 has the village's name (villages); checked against its district or sub-district
--   'subdistrict' median of the checked village points in the village's sub-district
--   'district'    median of the checked points in the district
-- NULL means no usable point; search then ranks by district and state only.
-- Idempotent and additive.

ALTER TABLE geo_post_offices ADD COLUMN IF NOT EXISTS place_lat double precision;
ALTER TABLE geo_post_offices ADD COLUMN IF NOT EXISTS place_lng double precision;
ALTER TABLE geo_post_offices ADD COLUMN IF NOT EXISTS place_coord text;

ALTER TABLE geo_villages ADD COLUMN IF NOT EXISTS place_lat double precision;
ALTER TABLE geo_villages ADD COLUMN IF NOT EXISTS place_lng double precision;
ALTER TABLE geo_villages ADD COLUMN IF NOT EXISTS place_coord text;

ALTER TABLE geo_districts ADD COLUMN IF NOT EXISTS place_lat double precision;
ALTER TABLE geo_districts ADD COLUMN IF NOT EXISTS place_lng double precision;
