# @cybercontrol/backend-customers



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-customers` (library)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-drive`, `packages/backend-documents`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Logging:** log profile ids and `maskPhone(phone)` from backend-core (`***2901`). Never log
  customer names, raw phones or document field values.
- **Card sides** (`src/cardSiblings.ts`, `GET /api/customers/card-siblings/:phone/:fileId`):
  `pickCardSiblings` pairs the opened card with the other side of the same card and answers
  `{ type, side, orderedFileIds, via }`. `via` says how the other side was found: `number` (the same
  card number read on both) or `name` (a number was not read on one of them, so only the name
  matched) or `null` (no other side). A same-number match wins over a newer name-only one. A name
  match can be a different person on the same phone, so callers ask the operator before adding it.
  Never pairs two images of the same side. Tests: `src/cardSiblings.test.ts`.
- **Move and delete as functions** (`src/personFolders.ts`, exported): `moveFilesToPerson(ws,
  fileIds, personId)` is the body of `PATCH /files/person` (same checks, the per-phone lock,
  `person_source = 'operator'`, pins re-run) and answers `{ ok, moved, previous }` (each file's
  former `personId` / `personSource`, read under the lock, for the tool's audit) or a code
  (`file_not_found`, `mixed_phones`, `no_phone`, `wrong_person`, `person_gone`); the route maps
  the codes to its usual 404/400/409 (`MOVE_HTTP`, test `src/moveHttp.test.ts`). `deleteEmptyPerson(ws, personId)` soft-deletes a person only
  when they have no files, counted under the same lock (`person_has_files` otherwise). Both back
  the Hub tools `hub_move_files` / `hub_delete_person` (backend-operator-mcp). Against a real
  Postgres (`src/personFolders.integration.test.ts`, the "Documents DB tests" workflow, skipped
  without `CUSTOMERS_TEST_DATABASE_URL`): the SQL, workspace scoping, refusals, the previous
  filing, and a delete waiting for automatic filing that holds the phone lock.
- **People as functions** (`src/personFolders.ts`, exported): `renamePerson` and `mergePeople` are
  the bodies of `POST /persons/:id/rename` and `/merge` (same lock, re-keying and answers:
  `RENAME_HTTP`, `MERGE_HTTP`, test `src/moveHttp.test.ts`). New: `createPerson(ws, phone, name,
  relationship, userId)` and `setPersonFields(ws, personId, fields, userId, byAi)`. They back the
  Hub tools `hub_create_person`, `hub_update_person`, `hub_rename_person`, `hub_merge_people`.
  - `createPerson`: the phone must already be the workspace's (`storedCustomerPhone`: a file's
    `customer_id` first, then a person's phone, matched with or without 91 by `phoneForms`), and
    the person is stored under that spelling, so they share the household and the phone lock. A new
    number is `not_a_customer` (an AI can't add a number it could then message). A relationship
    comes from `RELATIONSHIPS` (empty is refused, not `self`); the same name key on the phone is
    `name_taken` with that person's id.
  - `setPersonFields`: values as the operator's, `null` removes, never creates or redirects.
    `byAi` adds `viaAi: true` and keeps the value it replaced on the entry (`replaced`: value,
    source, time), so an AI change can be undone from the row. Address learning
    (`learnFromProfile`) runs after it, as after `PATCH /persons/:id`.
  - `mergePeople` also returns what an undo needs: `previous` (each moved file and its former
    `person_source`), `rekeyed`, and `addedFields` (names of values only the merged person had).
  - DB tests in `src/personFolders.integration.test.ts`: phone spellings, another workspace's ids
    and phones, the replaced value, the merge record, a merge and a rename of one person at once.
- **Names are text** (`textOf`, `src/personName.ts`): a person's `name` or `displayLabel` from a
  request (`POST /persons`, `PATCH /persons/:id`, and the fields' `name` / `account_holder_name`)
  is used only as a string, a number, or a field object's text `value`; anything else counts as
  no name. `String(object)` once created a person named "[object Object]" (Dec 2026). Test:
  `src/personName.test.ts`.
- **Document conflicts:** `GET /api/customers/persons/:id/conflicts` returns `{ conflicts, pending }` from
  backend-documents `loadDocumentConflicts` and `countPendingExtractions`: fields where the person's documents
  disagree, and how many of their uploads are still being extracted. `POST /upload` records an
  `extraction_jobs` row for images and PDFs before the background extract. Errors
  return a generic message, never field values. Contract: `docs/contracts/person-document-conflicts.md`.
- **Per-person folders:** every route that adds or deletes a person of a phone (`POST /persons`,
  `PATCH /persons/:id` when it creates one, `DELETE /persons/:id`, `DELETE /households/:phone`,
  `POST /import-shared`) calls `householdChanged` from backend-documents after answering. A deleted
  person's own documents stay in Unsorted (held as an operator decision, never handed to another
  person); files only pinned to them by time are re-pinned. Pins are re-run, so files pinned to
  "the only person" go back to Unsorted when a second person appears.
- **Folder routes** (`src/personFolders.ts`, tested in `src/personFolders.test.ts`; contract in
  `docs/contracts/person-folders.md`): move files to a person or Unsorted
  (`PATCH /files/person`), rename (`POST /persons/:id/rename`) and merge
  (`POST /persons/:id/merge`). Each holds the same per-phone advisory lock as automatic filing and
  re-reads the people inside it.
  Rename and merge re-key `extraction_cache.person_key`, so a profile keeps its extracted fields.
  `POST /upload` with a `personId` of the same phone files the upload under that person.
- **Drive revoked:** `POST /upload` answers 409 `Google Drive is disconnected. Connect Drive again in
  Settings.` when Google refuses the sign-in (`invalid_grant`), and marks Drive revoked
  (`markDriveRevoked` from backend-drive). Later uploads, and a workspace with no Drive linked, get the
  same 409 (they used to get a 500 "Drive not connected").
- **Profiles read the person's filed files:** `GET /persons/:id` and `POST /share/:personId` pass the
  person's id to backend-documents' `deriveProfile`, so readings of every file firmly filed under them
  count (a shared profile includes them too).

- **Readings follow the filing:** `moveFilesToPerson`, `renamePerson`, `mergePeople` and
  `linkUploadToPerson` call backend-documents' `syncReadingKeys` inside the phone lock, so the readings
  of the person's files carry their phone and key (what the profile and the extension read). DB test
  in `src/personFolders.integration.test.ts`.
