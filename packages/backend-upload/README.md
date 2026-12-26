# @cybercontrol/backend-upload



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-upload` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-drive`, `packages/backend-documents`, `packages/backend-realtime`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

- **File type** (`src/mime.ts`, `sniffMime`): the worker often declares WhatsApp media as `application/octet-stream`, so every WhatsApp file was stored with that type (seen in production, Dec 2026). A missing or generic declared type is now read from the file's first bytes (JPEG, PNG, WebP, GIF, HEIC, PDF, MP4 video and audio, Ogg); a specific declared type is kept. The sharp image check still runs only when the sender declared an image, so a HEIC is not rejected. An undeclared file is queued for extraction (in memory and as a durable job) only when it is JPEG, PNG or PDF (`isUnextractable`; the vision step sends bytes as JPEG), the same rule as before the sniff. Existing rows are unchanged. Tests: `src/mime.test.ts`.

`POST /api/worker/upload`: the WhatsApp worker hands over each photo or PDF a customer sent. The
file goes to the cafe's Google Drive, a `drive_files` row is written, background extraction is
queued, and `new_whatsapp_file` is pushed to the cafe's Socket.IO room.

- Only the WhatsApp worker may call it. `requireWorkerSecret` (from backend-core) checks
  `x-worker-secret` against `WA_SECRET` before multer reads the body. Without the secret the
  request gets 401 and nothing is stored.
- The workspace, phone and sender name come from the worker, which is trusted after that check.
- Files are held in memory (50 MB limit) and uploaded to Drive one at a time.
- Logs show the extension, size, masked phone (`***2901`), workspace prefix and Drive file id.
  Never the file name, which starts with the sender's phone, or the sender's name.
- **Duplicates:** the worker retries a file the hub did not take with the same name (stable per
  WhatsApp message). A `drive_files` row with the same workspace, phone and file name means the
  file is already stored: the route answers `{ dedup: true, fileId }` without uploading. There is no
  time window, because a retry can come days later once the cafe links Drive. A second request for
  a name that is still uploading gets 503, so the worker comes back later. Tested in
  `src/dedup.test.ts`.
- A cafe without Drive gets 401 `Not connected to Drive`; the worker keeps the file and retries.
- When Google refuses the cafe's Drive sign-in (`invalid_grant`), the route marks Drive revoked
  (`markDriveRevoked` from backend-drive) and answers 401 `Not connected to Drive`. The worker's
  outbox keeps the file and retries with growing waits until the cafe links Drive again; later
  uploads get the 401 at once without calling Google.
