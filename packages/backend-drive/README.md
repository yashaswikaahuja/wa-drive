# @cybercontrol/backend-drive



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-drive` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-documents`, `packages/backend-operator-mcp`, `packages/backend-process`, `packages/backend-upload`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

Per-cafe Google Drive: OAuth linking, the file list, download and thumbnail proxies, tags and
deletes. Documents live in the cafe's own Drive (`drive.file` scope); tokens are in
`workspace_secrets`, one set per workspace, with no shared fallback.

Tags: `PATCH /api/drive/files/:id/tag` also sets `document_type.tagByOperator` on the file's cached
extraction, so a re-run of the document typing never replaces the operator's tag, even one equal
to the tag the AI had written (backend-documents `staleAutoTag`). An old cached result whose
`document_type` is a plain string is upgraded to `{ value, tagByOperator: true }` to carry it.
The mark and the tag are saved in one transaction that locks the file's row first (the re-run in
backend-documents `saveRerunResult` takes the same lock), so they succeed or fail together; a
failure returns 500, never `ok: true` with an unprotected tag. The transaction is
`setOperatorTag(fileId, workspaceId, tag)` (`src/operator-tag.ts`, exported), tested against
Postgres in backend-documents `src/rerun.integration.test.ts`. A file not in the workspace is a
404, a tag over `TAG_MAX_LENGTH` (64 characters, the column size, counted as Postgres counts them)
a 400; the tag is saved trimmed. Lock order: every transaction that locks both a file's
`drive_files` row and its `extraction_cache` row takes the file row first (this route,
backend-documents `saveRerunResult` and `upsertProfileFromExtraction`, backend-customers person
merge), so they cannot deadlock. The order holds per file, not across files: person rename
locks many cache rows and then `profiles`, and single-statement bulk updates take file rows in no
fixed order.

Linking Drive:
1. A cafe admin calls `POST /api/drive/auth-url` (login + admin role). The response holds a Google
   consent URL whose `state` is a 10-minute purpose token naming the admin's own workspace.
2. Google redirects to `GET /api/drive/callback`. The callback verifies the state, refuses a
   state that was already used, saves the tokens for that workspace only, and tells the opener
   window (`APP_ORIGIN` only) that Drive is connected.
3. `GET /api/drive/auth` (the old entry point that took any workspace id) answers 410.

File list: `GET /api/drive/files/ws` returns each file's `personId` (its per-person folder, or
null for Unsorted; see `docs/contracts/person-folders.md`).

Download with fit: `GET /api/drive/download/:fileId?fit=1&minKb=&maxKb=&w=&h=&formats=` returns a copy fitted to a portal's upload rule (`src/fit.ts`, `sharp` and `pdf-lib`). Images are resized, compressed, padded to a minimum size, or wrapped as a PDF; PDFs pass through and are only checked. With no fixed size, a picture over the KB limit is scaled down by one factor on both sides (shorter side kept at 120 px or more), so its shape never changes. A picture wrapped as a PDF for a cm rule gets a page of that physical size. A printed type (JPG) wins over the input's `accept="image/*"`; `image` counts only when nothing narrower was read. A fitted file is kept under the extension's 4 MiB download cap (`FIT_MAX_BYTES`) by shrinking when no size is fixed, or a quality search against the cap when one is; a result still over it is answered `413 { error: "fit_too_large", fit }` with `X-CC-Fit`. The stored file is never changed. The `X-CC-Fit` header reports `{ changed, ok, kb, width, height, format, notes }`. Without `fit=1` the route returns the stored file as before. Contract: `docs/contracts/drive-download-fit.md`. Tests: `src/fit.test.ts`.

Error pages never echo error text from Google or the request.

Revoked sign-in: when Google answers `invalid_grant` (the cafe revoked access, or the refresh token
expired, e.g. after 7 days while the OAuth app is in Testing), callers run `isDriveGrantError` and
`markDriveRevoked(wsId)`. That saves a `drive_revoked_at` row in `workspace_secrets` (no migration;
the tokens are kept but no longer used). While it exists, `getDriveForWorkspace` returns null and
`GET /api/drive/status` answers `{ connected: false, revoked: true }`, so Settings shows "Not
connected" with a hint instead of "Connected" while every upload fails. The OAuth callback clears
the mark (`clearDriveRevoked`). `GET /api/drive/status` also asks Google directly
(`checkDriveGrant`: refreshes an access token with the saved refresh token, 8 s timeout, one answer
per workspace kept for 60 s), so access removed from the cafe's Google account shows as "Not
connected" when Settings opens, before any upload fails. A network error or timeout changes
nothing. Checks that arrive together for one workspace share one Google refresh. A check only marks
Drive revoked while the refresh token it used is still the saved one, and one still running when
an admin links Drive again is reported as `unknown`, so it cannot revoke the new sign-in.
Tests: `src/revoked.test.ts`.

Every file route checks that the file belongs to the caller's workspace. Deleting a file also
deletes its extraction cache row for that workspace only, and only when the file was this cafe's.
