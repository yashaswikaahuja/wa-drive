# Address suggestions ranked near the cafe, from our own data

Date: 2026-11-23. Package: `packages/backend-address`.

## Decision

The profile village field ranks suggestions by distance from the cafe (`workspaces.lat/lng`),
using map points we build from the India Post directory's own office coordinates. No address
API is called while the operator types.

## Why not Google Places

- Google has already replaced its Places Autocomplete API once; each change means code changes
  on our side.
- Its results carry no LGD sub-district, block or post office. Filling those would mean matching
  Google's names to LGD by similarity, which is the guessing the engine was built to stop.
- It adds a key, billing, quota and a network dependency to every keystroke, and sends what the
  operator types to a third party.

## Why not pgvector embeddings

- Vectors rank rows we already have; they do not add missing places (urban localities).
- Text embeddings capture meaning, not spelling. Place-name mistakes are spelling and
  transliteration (Rajgir/Rajgarh, Charwara/carvar), which pg_trgm handles exactly and testably.
- Our embeddings come from an outside API (svc-knowledge, OpenRouter) and live in the
  extension-service database; per-keystroke calls would add latency, cost and a failure mode, and
  a model change would mean re-embedding about 800,000 rows.

## Why the points are checked

India Post coordinates are often missing, swapped or in the wrong district (on Bihar data, 931 of
9,057 offices had no matching point and 1,310 more failed the district check). A point is used
only when it agrees with the median of its district; villages without an office of their own
name take their sub-district's or district's centre. Distances from a district centre are used
for ranking but not shown. The build always starts from the raw data, so a rerun never builds on
an earlier result.
