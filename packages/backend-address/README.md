# @cybercontrol/backend-address

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-address` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-owner`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

Address engine for issue #367. Turns a scanned Aadhaar Secure QR or a typed address into
village, post office, police station, block, sub-district, district, state and pincode,
with a source and a confidence for every field.

Layers, tried in this order by `POST /api/address/resolve`:

0. **Aadhaar Secure QR** (`src/aadhaar-qr.ts`). Decoded offline: decimal number to bytes,
   gunzip, fields split on 0xFF, RSA-SHA256 signature checked against the UIDAI keys in
   `AADHAAR_QR_CERT_PEM` or `AADHAAR_QR_CERT_PATH`. A bad signature or an unreadable QR is
   ignored and the request falls through. Without keys the result is `unverified`.
1. **Official reference data** in our own Postgres: India Post pincode directory
   (`geo_post_offices`) and LGD villages (`geo_villages`, `geo_districts`). Loaded with
   `scripts/import-*.mjs`; see `deploy/docs/ADDRESS-ENGINE.md`.
2. **Resolver** (`src/resolver.ts`): labels stripped, Devanagari transliterated, sound-alike
   keys (`src/normalize.ts`), pg_trgm similarity inside the district the pincode points to.
3. **Learned facts** (`src/learning.ts`) for what the official data lacks, mainly police
   stations. Evidence comes from profile saves (`learnFromProfile`, called by
   backend-customers), signed QR scans, and employee review in the owner panel
   (`/owner/address/facts`). Conflicting values are kept side by side.

Rules:

- Shared tables hold geography only. Evidence rows carry a workspace id and a sha256 of the
  profile id, never names, numbers or the raw QR. The decoder drops name, date of birth,
  gender, photo and reference id before returning.
- Never log the QR payload or the typed address.
- `placeKey()` output is stored in the `*_key` columns. Changing it means re-running both
  import scripts and accepting that existing learned facts may need a re-key.
- The UI must save a field it took from this engine with `source: 'address_engine'`, so a
  later edit counts as a correction.

Tests: `pnpm build && pnpm test`. The database tests run when
`ADDRESS_TEST_DATABASE_URL` points at a throwaway Postgres 15+ with pg_trgm; they drop and
recreate the address tables.
