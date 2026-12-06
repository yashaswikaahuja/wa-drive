# Per-person folders (Hub API to frontend)

Owners: `packages/backend-customers` (backend) serves the routes; `packages/backend-drive` adds
`personId` to the file list. `apps/frontend` shows them: folders in `features/files/FileManager.tsx`, member chips in `features/whatsapp/WhatsApp.tsx`.
The Chrome extension (`apps/extension/popup.ts`, Files pane) shows only the opened person's files,
with unsorted ones behind a button; read-only. It takes people from its own customer list
(`profiles_list` over WSS, `GET /profiles` fallback), grouped by phone, instead of calling
`/customers/households`.
Background: `docs/decisions/per-person-folders.md`.

Files stay in Google Drive. A file's folder is `drive_files.person_id`, a person (`profiles` row)
of the same customer phone, or null ("Unsorted"). All routes need the operator's bearer token and
act on that workspace only.

## Read

- `GET /api/drive/files/ws`: each file now has `personId` (uuid or null).
- `GET /api/customers/households` (unchanged): `[{ phone, persons: [{ id, name, displayLabel }] }]`.
  The folder name is `displayLabel || name`.

## Move files: `PATCH /api/customers/files/person`

Body `{ "fileIds": ["<drive file id>", ...], "personId": "<uuid>" | null }`. 1 to 500 ids, all of
one phone; the person must be on that phone. Recorded as an operator decision
(`person_source = 'operator'`), which automatic filing never changes. `200 { ok, moved }`;
`400` bad body, mixed phones or a person of another phone; `404` unknown file.

## Rename a person: `POST /api/customers/persons/:id/rename`

Body `{ "name": "..." }`, 2 to 120 characters with a letter. Sets `display_label` and re-keys the
person's rows in `extraction_cache.person_key`, so the profile keeps its extracted fields.
`200 { ok, id, name }`; `409 { error, personId }` when another person on the phone already has
that name (merge them instead); `404` unknown person.

## Merge two people: `POST /api/customers/persons/:id/merge`

Body `{ "intoId": "<uuid>" }`, both on the same phone. Moves `:id`'s files (time-pinned ones
become `operator`, so re-pinning keeps them) and extractions to `intoId`, adds saved values only
`:id` had (`intoId`'s win), then soft-deletes `:id` with `merged_into = intoId` (migration 027).
Later documents with `:id`'s name are filed under `intoId`, so a merge does not split again.
`200 { ok, id, movedFiles }`; `400` same id or different phones; `404` unknown person.

## Upload into a person's folder

`POST /api/customers/upload` accepts an optional `personId` form field. When it is a person of
the upload's phone, the new file is filed under that person (`operator`).
