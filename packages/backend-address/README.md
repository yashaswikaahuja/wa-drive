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
except photos and signatures. Documents typed `aadhaar` get the full QR search and the address
engine (`enrichAadhaarSuggestion` in `src/document-enrich.ts`), with the AI-read fields as the
fallback. Other documents get a quick QR search and change only when an Aadhaar QR is found on
the page. There is no separate address screen; the result lands in the same extraction
suggestions the operator already confirms on the profile. Old XML QRs (cards before about
2019) are read too, marked `unsigned`.

Layers, in order:

0. **Aadhaar Secure QR.** `src/qr-locate.ts` finds the QR in the page: whole image first, then
   zxing's position of a QR it saw but could not decode, cropped, enlarged and cleaned, then
   overlapping tiles. `src/qr-image.ts` holds the zxing setup (wasm loaded from node_modules).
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
3. **Learned facts** (`src/learning.ts`) for what the official data lacks, mainly police
   stations. Evidence comes from profile saves (`learnFromProfile`, called by
   backend-customers) and employee review in the owner panel (`/owner/address/facts`).
   Conflicting values are kept side by side.

Fields written by the engine keep `source: 'document'` and add `addressSource`
(`aadhaar_qr`, `reference` or `learned`), plus `readValue` (what the AI read) and
`alternatives` when they differ. backend-customers stores `addressSource` on the profile.

`POST /api/address/resolve` exposes the same engine for other callers (extension, tools).

Rules:

- Shared tables hold geography only. Evidence rows carry a workspace id and a sha256 of the
  profile id, never names, numbers or the raw QR. The decoder drops name, date of birth,
  gender, photo and reference id before returning.
- Never log the QR payload or the address.
- The engine's own output is never counted as new evidence (`reference` and `learned`
  values are skipped; a signed QR value counts once). Editing an engine value counts as a
  correction against it.
- `placeKey()` output is stored in the `*_key` columns. Changing it means re-running both
  import scripts and accepting that existing learned facts may need a re-key.

Tests: `pnpm build && pnpm test`. The database tests run when
`ADDRESS_TEST_DATABASE_URL` points at a throwaway Postgres 15+ with pg_trgm; they drop and
recreate the address tables.
