# @cybercontrol/backend-address

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-address` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-documents`, `packages/backend-owner`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

Address engine for issue #367. Fills village, post office, police station, block,
sub-district, district, state and pincode, with a source and a confidence for every field.

**Main entry: document extraction.** backend-documents runs the QR step on every document
except photos and signatures. For documents typed `aadhaar` the QR is read first, before any AI
call (`scanAadhaarQr` in `src/document-enrich.ts`). Only the address comes from the QR. A usable
QR (valid or unverified signature, or an old unsigned XML QR) means the AI is not asked for
the address keys (`QR_ADDRESS_KEYS` in backend-documents) and reads only the rest: name, date
of birth, gender, Aadhaar number. A missing, blurred or badly signed QR means the AI reads
everything and the engine (`enrichAadhaarSuggestion`) cleans its address.
Other documents get a quick QR search and change only when an Aadhaar QR is found on
the page. There is no separate address screen; the result lands in the same extraction
suggestions the operator already confirms on the profile. Old XML QRs (cards before about
2019) are read too, marked `unsigned`.

Layers, in order:

0. **Aadhaar Secure QR.** `src/qr-locate.ts` finds the QR in the page: whole image first, then
   zxing's position of a QR it saw but could not decode, cropped, enlarged (1000 to 2000 px) and
   cleaned (plain, thresholded, and gamma with strong sharpening for blurred JPEGs), then
   overlapping tiles. A QR too blurred for any of these goes to the AI fallback.
   `src/qr-image.ts` holds the zxing setup (wasm loaded from node_modules).
   `src/aadhaar-qr.ts` decodes offline: decimal number to bytes,
   gunzip, fields split on 0xFF, RSA-SHA256 signature checked against UIDAI's public keys, bundled in
   `certs/uidai-secure-qr.crt` (`AADHAAR_QR_CERT_PEM` or `AADHAAR_QR_CERT_PATH` replace the bundle;
   add each new UIDAI certificate there, see `certs/README.md`). Signed UIDAI data replaces the AI reading.
   No QR, an unreadable QR or a bad signature falls through to the AI-read fields.
1. **Official reference data** in our own Postgres: India Post pincode directory
   (`geo_post_offices`) and LGD villages (`geo_villages`, `geo_districts`). Loaded with
   `scripts/import-*.mjs` (`scripts/indiapins-to-csv.mjs` prepares the pincode file); in production
   the "AWS MVP address engine data" workflow runs them. See `deploy/docs/ADDRESS-ENGINE.md`.
2. **Resolver** (`src/resolver.ts`): labels stripped, Devanagari transliterated, sound-alike
   keys (`src/normalize.ts`), pg_trgm similarity inside the district the pincode points to.
   A village counts as confirmed only when one LGD village of that district matches at
   similarity 0.8 or more (`VILLAGE_CONFIRM_SIMILARITY`). Only then are the LGD spelling,
   sub-district and block applied and learned facts tied to the village code. `ResolveResult.place`
   says what the place turned out to be: `village` (LGD confirmed), `hamlet` (linked to an LGD village), `locality` (colony,
   society, ward, tola: kept in the address line, never stored as the village) or `unconfirmed`
   (kept as read, `needsReview`, LGD near-matches only offered in `options.village`).
   For a QR whose vtc is just the post-office or sub-district town (location "charwara", vtc
   "Atri"), the location is the village; the town is not tried in its place.
3. **Learned facts** (`src/learning.ts`) for what the official data lacks, mainly police
   stations. The police station is never guessed: neither the QR, India Post nor LGD has one,
   so it is filled only by the operator or a learned fact. Evidence comes from profile saves (`learnFromProfile`, called by
   backend-customers) and employee review in the owner panel (`/owner/address/facts`).
   Conflicting values are kept side by side.

Fields written by the engine keep `source: 'document'` and add `addressSource`
(`aadhaar_qr`, `reference` or `learned`), plus `readValue` (what the AI read) and
`alternatives` when they differ. backend-customers stores `addressSource` on the profile.

`POST /api/address/resolve` exposes the same engine for other callers (extension, tools).
`GET /api/address/villages` (`src/village-search.ts`) suggests LGD villages, hamlets and towns
(India Post head and sub offices, because LGD lists no urban places) while the operator types the
profile village. The profile's district ranks first (sound-alikes matched only there), then its
state, then India (name start only, for speed: the state and India scopes rank inside the
`idx_geo_villages_key_prefix` index, migration 024, and read only the top rows from the table,
because a 3-letter prefix matches thousands of villages). Results near the cafe rank higher and carry
`distanceKm`: `src/cafe-location.ts` reads `workspaces.lat/lng` (GPS or typed is precise, an IP
guess only sets the state; cached 5 minutes per workspace), and `src/coordinates.ts` builds a map
point for every office, village and district from the raw India Post coordinates
(`scripts/import-coordinates.mjs`, migration 023). A raw point is used only when it agrees with
its district; a village takes the point of the one office named like it, else its sub-district's
or district's centre. Every build computes from the raw data, so reruns give the same result, and
writes only rows whose point changed (`changed` in the stats is 0 on a rerun); the import script
and the workflow vacuum the geo tables afterwards, because rewritten rows slow village search.
Contract in `docs/contracts/address-api.md`.

**Live check** (`scripts/live-check.mjs`): fixed searches from fixed cafe locations (Rajgir town
near Rajgir, Gaya, Patna, the Charwara hamlet, Bikaipur in its profile district, the nearest Rampur
from a Gaya and a Patna cafe, no distance for an IP-only location). It calls `searchVillages`
directly, so no login is needed. Production runs it inside the backend container after every
backend deploy and every data run (workflow "AWS MVP address check"); locally:
`ADDRESS_LIB=dist DATABASE_URL=... node scripts/live-check.mjs`. Known gaps (Kankarbagh, an urban
locality) are listed as `pending` and never fail; when one starts passing, the output says so.
Add a case whenever a search answer is fixed, so it stays fixed.

**Hamlets** (`geo_village_aliases`, migration 022): LGD lists revenue villages only. A hamlet
such as Charwara (a hamlet of Bikaipur, LGD 255133, Muhra, Gaya) is linked to its LGD village by
an employee or the owner (`POST /owner/address/aliases { alias, villageCode, kind? }`,
`GET /owner/address/aliases`), never learned automatically. The resolver then confirms the
hamlet (`place.kind = 'hamlet'`, `place.village` the LGD village), keeps the hamlet name as the
village value, fills sub-district and block from LGD and shares learned facts with the LGD
village. The resolver works without the table until 022 is applied.

**Sub-divisions** (`geo_block_subdivisions`, migration 025): LGD's village and sub-district lists
stop at the block, but Bihar forms (RTPS) ask for the sub-division (anumandal) first and load the
Block list only after it. The migration holds the 537 Bihar blocks in their 101 sub-divisions, taken
from the Bihar General Administration Department's listing in LGD
(`scripts/block-subdivisions-from-lgd.mjs` regenerates it; add a migration to refresh). Village
search adds `subDivision` to each village or hamlet from its block; the resolver does not set it yet.
Search works without the table until 025 is applied.

Rules:

- Shared tables hold geography only. Evidence rows carry a workspace id and a sha256 of the
  profile id, never names, numbers or the raw QR. The decoder drops name, date of birth,
  gender, photo and reference id before returning; identity fields come from the AI reading.
- Never log the QR payload or the address.
- The engine's own output is never counted as new evidence (`reference` and `learned`
  values are skipped; a signed QR value counts once). Editing an engine value counts as a
  correction against it.
- `placeKey()` output is stored in the `*_key` columns. Changing it means re-running both
  import scripts and accepting that existing learned facts may need a re-key.

Tests: `pnpm build && pnpm test`. The database tests run when
`ADDRESS_TEST_DATABASE_URL` points at a throwaway Postgres 15+ with pg_trgm; they drop and
recreate the address tables.
