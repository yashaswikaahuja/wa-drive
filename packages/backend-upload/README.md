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
