# Address API (backend to frontend)

Owner: `packages/backend-address` (backend). Used by `apps/frontend` (profile village field).
All routes need the operator JWT. Geography only: requests and results are never logged.

## GET /api/address/villages

Village and town suggestions while the operator types.

Query: `q` (2 to 80 characters, required), `district`, `state` (optional, at most 80 each).

Ranking: how well the name matches first (names that start with what was typed), then the given
district, then its state, then distance from the cafe. The cafe is the signed-in workspace's
location (`workspaces.lat/lng`, captured by the location banner). With a district given, distance
only orders places inside it. Without one, places near the cafe come first and the cafe's state
counts as the state. An IP-guessed cafe location only sets the state. Sound-alikes are matched
only inside the given district and the cafe's districts; the state and India are searched by name
start, which keeps each request fast. A town ranks just above a village with the same name. All
of India is searched from 3 letters on.

Response: up to 10 items.

```json
[
  { "kind": "hamlet", "code": 255133, "name": "Charwara", "lgdVillage": "Bikaipur", "subDistrict": "Muhra",
    "block": "Mohra", "subDivision": "Neemchak Bathani", "district": "Gaya", "state": "Bihar" },
  { "kind": "town", "code": null, "name": "Rajgir", "lgdVillage": null, "subDistrict": null, "block": null,
    "subDivision": null, "district": "Nalanda", "state": "Bihar", "pincode": "803116", "postOffice": "Rajgir", "distanceKm": 40 }
]
```

- `kind`: `village` (LGD village, `code` is its LGD code), `hamlet` (linked to an LGD village in
  `geo_village_aliases`; `name` is the hamlet, `lgdVillage` the LGD village), or `town` (an India
  Post head or sub office, since LGD's village list has no urban places; `pincode` and
  `postOffice` set, `code` null).
- `name` goes in the village field.
- `subDivision` (nullable): the sub-division (anumandal) of the village's block, from
  `geo_block_subdivisions` (migration 025, Bihar only). A village LGD gives no block takes the
  sub-division its sub-district's other villages share, only when they all agree. Null for towns,
  other states, and servers where 025 is not applied. Clients treat a missing field as null.
- `distanceKm` (optional): straight-line km from the cafe, rounded. Present only when the cafe's
  location is GPS or typed and the place's map point is its own or its sub-district's centre
  (a district centre is too rough to show). Show it as approximate ("~40 km").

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
