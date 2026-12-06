# @cybercontrol/backend-drive



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-drive` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`, `packages/backend-customers`, `packages/backend-documents`, `packages/backend-process`, `packages/backend-upload`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

Per-cafe Google Drive: OAuth linking, the file list, download and thumbnail proxies, tags and
deletes. Documents live in the cafe's own Drive (`drive.file` scope); tokens are in
`workspace_secrets`, one set per workspace, with no shared fallback.

Linking Drive:
1. A cafe admin calls `POST /api/drive/auth-url` (login + admin role). The response holds a Google
   consent URL whose `state` is a 10-minute purpose token naming the admin's own workspace.
2. Google redirects to `GET /api/drive/callback`. The callback verifies the state, refuses a
   state that was already used, saves the tokens for that workspace only, and tells the opener
   window (`APP_ORIGIN` only) that Drive is connected.
3. `GET /api/drive/auth` (the old entry point that took any workspace id) answers 410.

File list: `GET /api/drive/files/ws` returns each file's `personId` (its per-person folder, or
null for Unsorted; see `docs/contracts/person-folders.md`).

Error pages never echo error text from Google or the request.

Every file route checks that the file belongs to the caller's workspace. Deleting a file also
deletes its extraction cache row for that workspace only, and only when the file was this cafe's.
