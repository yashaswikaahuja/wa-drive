# Address API (backend to frontend)

Owner: `packages/backend-address` (backend). Used by `apps/frontend` (profile village field).
All routes need the operator JWT. Geography only: requests and results are never logged.

## GET /api/address/villages

Village suggestions while the operator types.

Query: `q` (2 to 80 characters, required), `district`, `state` (optional, at most 80 each).
A known district narrows the search to it; otherwise `state`; otherwise all of India.

Response: up to 10 items, prefix matches first.

```json
[
  { "code": 255133, "name": "Charwara", "lgdVillage": "Bikaipur", "subDistrict": "Muhra",
    "block": "Mohra", "district": "Gaya", "state": "Bihar" }
]
```

- `code` is the LGD village code.
- `name` goes in the village field. For a hamlet (`geo_village_aliases`) it is the hamlet and
  `lgdVillage` is the LGD village it belongs to; for an LGD village `lgdVillage` is null.

Errors: 400 bad query, 503 `address_engine_not_installed`, 500 `address_village_search_failed`.

## POST /api/address/resolve

Body: `{ qr?: string, input?: { village, post_office, police_station, block, sub_district, district, state, pincode }, profileId?: uuid }`.

Response: `ResolveResult` from `src/resolver.ts`: `fields` (each `{ value, source, confidence,
needsReview, alternatives?, conflict? }`, source `aadhaar_qr | operator | reference | learned`),
`qr`, `village` (the confirmed LGD village or null), `place` (`village | hamlet | locality |
unconfirmed`), `options`, `scopeKey`.

The frontend calls it after a village is picked, with the pick's village, district, state,
sub-district and block, to get learned post office and police station.

## Saving picked values

The frontend saves through `PATCH /api/customers/persons/:id` with
`{ source: 'address_engine', addressSource: 'reference' | 'learned' }` on each filled field, so
the learning layer does not count the engine's own suggestions as new evidence. The village
itself is saved as `source: 'manual'`.
