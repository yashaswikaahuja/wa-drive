# @cybercontrol/backend-documents



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-documents` (library)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-drive`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-forms`, `packages/backend-operator-mcp`, `packages/backend-owner`, `packages/backend-process`, `packages/backend-upload`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
- **Source folders:** `src/services/`
<!-- generated:end -->

## Purpose and rules

- **Vision calls** (`src/vision.ts`, tested in `src/vision.test.ts`): Mistral (Pixtral) first, Groq
  second. A 429 waits for `Retry-After` (at least 2 s, 4 s; at most 20 s), and after three it goes
  to Groq: the limit is per key, so the other Mistral models would be limited too. Groq's default
  model is `qwen/qwen3.8-27b` (`llama-4-scout` was retired; override with `GROQ_VISION_MODEL`).
  When no provider answers, `callVision` throws `VisionUnavailableError`. It used to return an
  empty answer, which was saved as "other, Needs type" and never retried; now the extraction job
  stays pending and the recovery sweeper runs it again.
- **Tags** (`tagForSuggested`): seed types use their label (`DOC_TYPE_LABELS`). A learned type uses
  the model's short title (e.g. "Salary Slip"); it used to get no tag, which the Hub showed as
  "Needs type". An unknown document is "Needs type", unless the model is sure (confidence ≥
  `SURE_OTHER_CONFIDENCE`, 0.75) that it is "other" (newspaper, promotion, receipt): that is
  "Other". The automatic tag only fills an empty or "Needs type" tag, never an operator's.
- **Classifier rules** (`buildClassifyPrompt`, temperature 0): an ID type only when the image is
  that document of one person. App screenshots (recharge, SIM port, UPI, receipts), news, job
  notices, adverts, greetings, packaging and photos of places or things are "other"; any photo of people (selfie, portrait, a group or family photo) is "photo" (a Dec 2026 rule had put group photos under "other", so selfies of two people became Other), even when they mention
  Aadhaar, Ayushman or a licence. A form is one applicant's application form; a residence, caste or
  income certificate is "certificate"; a family ration card is still `ration_card`. (Seen in production: ~100 Airtel recharge screens typed
  "form", Ayushman job notices typed "ayushman".)
- **English name with the Hindi one** (`mergeExtractMaps`): a saved list that has `name_devanagari`
  but no `name` gets `name` added. The owner's 10th and 12th marksheet lists (in all workspaces)
  had only the Hindi name, so marksheets gave the profile no name. Test: `src/doc-extract-maps.test.ts`.
- **Learned rules are per workspace** (`doc-extract-maps.ts`): `getExtractFieldsForType(type, workspaceId)` reads that cafe's maps (the owner's overrides, which the owner panel writes into every workspace, plus the cafe's learned rules), cached 60 s per workspace. `saveExtractRule` starts from that workspace's own stored maps. Until Dec 2026 both read whichever workspace was created last, so a cafe got another cafe's learned field lists and every save copied them in. Without a workspace (owner panel) the read is unchanged. Test: `src/extract-rules-workspace.test.ts`.
- **Rule maker** runs only for unclear files, never for a sure "other". `settleProposedType`
  maps its answer to a seed type when it is an alias ("ayushman_card" → `ayushman`, using the seed
  field map, no learned copy). An invented name for a file the classifier called a seed type goes
  to Needs type instead of replacing it.
- **Operator-set type keeps the AI's answer** (`applyConfirmedDocumentType`, `aiGuessOf`): the
  operator's result stores `document_type.aiGuess` = `{ value, confidence, needsType }` from the
  cached AI result before it (a second correction keeps the first guess). The extraction inspect
  workflow counts AI type against operator type from it. Test: `src/ai-guess.test.ts`.
  A type an AI app set through the Hub tools (`via: 'ai'` option) also stores
  `document_type.via = 'ai'`: it is still `source: 'operator'` (automatic typing never changes it),
  and the accuracy report (`aws-mvp-extract-inspect.yml`) leaves it out. The marks are set by
  `markOperatorType` (exported, tested in `src/ai-guess.test.ts`). Option `keepTag`: the result is
  written but not the tag (a re-read of a file whose tag a person typed).
- **Re-runs** (`recoverStuckExtractions`, fed by the owner workflow `aws-mvp-extract-requeue.yml`,
  whose file selection is `sql/extract-requeue-pick.sql` and whose write is
  `sql/extract-requeue-apply.sql`: the workflow runs both as `WITH pick AS (\n<pick>\n)\n<body>;`
  through psql, and `src/rerun.integration.test.ts` builds the same text against Postgres, so change
  them only there; neither file may contain a semicolon):
  a job whose file has an operator-set type is marked done without a new AI call. Otherwise the
  new tag may replace the tag the earlier automatic result wrote (`staleAutoTag`), so a selfie
  tagged "Other" before the photo fix becomes "Photo"; an operator's tag is never replaced.
  After the AI call, `saveRerunResult` runs one transaction that first locks the file's
  `drive_files` row (as the Drive tag route does, so the two cannot interleave), reads the tag
  and the cached result as they are now, and writes both or neither. An operator type set
  meanwhile wins (nothing written). `operatorOwnsTag` decides whether the current tag is the
  operator's (marked `tagByOperator` by the tag route, or a real tag that is neither the old nor
  the new automatic one) and `rerunTag` which tag stays. A failed read or write throws, so the
  job goes back to pending. An old row whose `document_type` is a plain string, not upgraded by
  the tag route, keeps a real tag (not empty, not "Needs type") as the operator's, even one equal
  to the new label: it cannot be told from a pick made before the mark existed, so an old AI tag
  on such a row also stays (the safe side). A real tag on a file with no stored result yet is
  also the operator's (the tag route had no row to mark). The normal extraction path tags only
  through `cacheExtraction`, which writes the tag in the same transaction as the result and only
  when the result is saved (it returns false otherwise: another workspace's row, or an error,
  rolled back), so no automatic tag exists without a result. When nothing is saved, the upload
  path also files nothing and leaves its job pending: it throws, retries twice, and the
  recovery sweeper takes the job after that (from #562; test: `src/cache-write.test.ts`). That transaction locks the file row
  first; on the file's first result it marks a real tag already there as the operator's (tagged
  while the first extraction ran; `firstResultFor`). It keeps an existing mark, and no
  automatic tag (not even over "Needs type") is written over a marked file. Test:
  `src/stale-tag.test.ts`; against a real Postgres (row locks, both orders of a race with the
  tag route, plain-string upgrade, rollback) `src/rerun.integration.test.ts`, run by the
  "Documents DB tests" workflow and skipped without `DOCUMENTS_TEST_DATABASE_URL` (the workflow
  fails if any test is skipped; the test refuses a database whose name does not end in `_test`).
  The re-run's cache write never goes over a `source = 'operator'` row, even one saved after its
  read (nothing is written then). Lock order, also in `upsertProfileFromExtraction`: the
  `drive_files` row, then its `extraction_cache` row, so these transactions cannot deadlock. The first
  read of the stored result throws on error (no `getCachedExtraction`), so a failed read sends
  the job back to pending instead of spending an AI call on an operator's file.
Document extraction (classify, typed field read, cache, profile upsert) lives in
`src/extraction.ts`. Only the Aadhaar QR order is described here so far:

- **Document conflicts** (`src/documentConflicts.ts`): `findDocumentConflicts(rows, overrides)` is pure.
  It compares a person's per-document `name`, `father_name`, `mother_name` and `dob` and returns the fields
  where the values differ. Names are compared word by word without case, punctuation or honorifics; Hindi
  and English spellings are kept apart; DOBs are compared as dates. `loadDocumentConflicts` reads the rows
  by `drive_files.person_id`, falling back to phone and `person_key` for unfiled rows. `deriveProfile` still
  picks one value per field; this keeps the losers for the warning. `countPendingExtractions(workspaceId,
  personId)` counts the person's `extraction_jobs` still pending or processing (last hour; 0 if the table
  is absent). Contract:
  `docs/contracts/person-document-conflicts.md`. Tests: `src/documentConflicts.test.ts`.

- **PDF pages** are rendered by `renderPdfPages` (`src/pdf-render.ts`, exported for `hub_view_file` in backend-operator-mcp; option `maxPx` renders with `pdftoppm -scale-to` instead of the dpi, so a huge page stays bounded, used by `hub_make_print_doc`): `pdftoppm` runs async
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
- **Per-person folders** (`src/person-filing.ts`, tested in `src/person-filing.test.ts`). Every
  extraction outcome calls `fileDocument`, which sets `drive_files.person_id` (migration 026) to a
  profile of the same phone. Files stay in Drive. `person_source` records how:
  - `name`: the document's extracted name matched or created the person (`upsertProfileFromExtraction`,
    whole-name fuzzy match within the phone, now returning the profile id and serialised per phone
    with an advisory lock so one new person gets one profile; the file is linked inside that same
    lock, so a merge or rename of the phone cannot land between match and link). A name that
    matches a person merged away in the File Manager (`profiles.merged_into`, migration 027)
    resolves to the person it was merged into (`resolveMergedPerson`).
  - `nearby`: no name (photo, signature, Aadhaar back, "Needs type"): the only person whose named
    document arrived within 30 min (`NEARBY_WINDOW_MS`). Two or more people in the window (a ration
    or Ayushman card family burst) leaves it unsorted for the operator.
  - `only_person`: no name and the phone has exactly one person; undone when a second person appears.
  - `operator`: a manual move, or a deleted person's own documents held in Unsorted
    (`person_id` NULL); never changed automatically. A name beats `nearby`/`only_person`.
  `planPins` holds these rules as a pure function. `backfillPersonLinks` files older rows from the
  cached extractions, 25 a minute, no AI calls (`person_checked_at` marks done rows; a file whose
  phone is still an unresolved LID, or whose name lookup failed, stays unchecked and is retried,
  at most 5 times via `person_filing_attempts`, failing rows sorted last so they cannot stall it);
  `PERSON_BACKFILL=0` turns it off.
- **A person's readings follow the filing** (`deriveProfile(..., { personId })`, `PERSON_READINGS_SQL`, Dec 2026):
  with the person's id, the profile reads every extraction of a file firmly filed under that person
  (`person_source` operator or name, `FIRM_FILING_SOURCES_SQL`), plus a phone + person-key match
  for a file not firmly filed under anyone. A time pin is a guess: its reading counts for the pinned
  person only when it has no person key (48 of one cafe's 60 unlinked readings, Dec 2026); a pinned
  reading with a key counts by key, as in `syncReadingKeys` and the extension, so the two never
  give one reading to different people (the extension still misses key-less pinned readings). It used to match by key
  alone, so readings of moved files, renamed people, or readings saved without a key or under
  another phone spelling were missing (about half the filed files in one cafe). Without personId
  the old rule applies. Callers: `GET /persons/:id` and `POST /share/:personId` (backend-customers),
  `/forms/readiness` (backend-forms), `hub_form_readiness` (backend-operator-mcp). The extension's
  fill planner has its own copy (svc-fill-planner). DB tests in `src/rerun.integration.test.ts`.

- **Reading keys follow the filing** (`syncReadingKeys`, `src/reading-keys.ts`, Dec 2026): readings are
  found by phone + person key, which had drifted from the filing (about half of one cafe's filed
  files). The filed person's phone and key are now written onto the readings of firmly filed files
  (`person_source` operator or name; time pins keep theirs) when a document is filed by name
  (`upsertProfileFromExtraction`, `linkByName`: the filing wins over the name match), and by
  backend-customers on move, rename, merge and upload into a person's folder. `PERSON_KEY_SQL` is
  the Hub's person key in SQL. Migration 034 fixed existing rows once; the old values are in
  `extraction_cache_keys_before_034` with the values 034 wrote; the undo statement in the migration
  restores only rows still holding those. Migration 035 drops the table 30 days after the deploy
  (2027-01-28, #588).
  `src/reading-keys.test.ts` fails when a new `UPDATE drive_files ... SET person_id` in a
  backend package has no `syncReadingKeys` call after it. DB tests in
  `src/rerun.integration.test.ts`.
