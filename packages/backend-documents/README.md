# @cybercontrol/backend-documents



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-documents` (library)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-drive`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-forms`, `packages/backend-owner`, `packages/backend-process`, `packages/backend-upload`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
- **Source folders:** `src/services/`
<!-- generated:end -->

## Purpose and rules

Document extraction (classify, typed field read, cache, profile upsert) lives in
`src/extraction.ts`. Only the Aadhaar QR order is described here so far:

- **PDF pages** are rendered by `renderPdfPages` (`src/pdf-render.ts`): `pdftoppm` runs async
  with a 30 s timeout, arguments as an array (no shell), its own temp directory, and at most two
  conversions at once. It used to be `execSync`, which froze the whole hub for every cafe while a
  PDF converted, with no time limit. A failed or timed-out conversion throws.

- **Aadhaar: QR first.** `extractFieldsForType` reads the Aadhaar QR (`scanAadhaarQr` from
  backend-address) before the vision call. With a usable QR the AI is asked only for the
  fields outside `QR_ADDRESS_KEYS` (address, village, post office, police station, block,
  sub-district, district, state, pincode), and any address value the model returns is dropped.
  The QR address, checked against LGD by the address engine, fills those keys.
- No QR, a blurred or unreadable QR, or a bad signature: the AI reads every field as before and
  the engine cleans its address.
- A failing AI call with a usable QR keeps the QR address instead of failing. If the address
  tables cannot be read, the QR address is still written, unconfirmed and marked for review.
- `QR_STEP_VERSION` (now `v2`): cached Aadhaar results from an older step are re-extracted once
  by the Extract button (`needsQrStepRerun`). v1 results carried a guessed police station.
- **Saved values win** (`deriveProfile`): the profile is rebuilt from the extractions on every read;
  saved values replace them when `isOperatorConfirmed(source)`: `manual`, `document_corrected`,
  `shared` or `address_engine` (address fields ticked after picking an LGD village). Any other source
  in `profiles.data` is stored but hidden by the document values.
- **Face tools keep no images.** `cropAndAlignFace` works on the buffer it is given; there is no
  "last image" store any more.
- **Extraction cache is per workspace.** `getCachedExtraction(fileId, workspaceId)` filters by
  both. `cacheExtraction` never overwrites a row owned by another workspace (`file_id` is the global
  primary key) and tags only that workspace's `drive_files` row.
- **No customer data in logs.** Log file ids and `maskPhone(phone)` from backend-core; never names,
  phones or field values read from a document.
