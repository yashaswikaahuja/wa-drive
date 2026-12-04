# @cybercontrol/backend-whatsapp



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-whatsapp` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-realtime`, `packages/backend-operations`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Logging:** the connected cafe number is logged as `maskPhone(phone)` from backend-core
  (`***2901`). Never log raw phone numbers or names.
- **File status relay** (`POST /api/worker/event`, `event: "file_status"`): the worker reports a
  customer's file as `downloading`, `waiting` or `failed` before it is stored. The route checks
  `phone`, `fileName` (200 characters at most) and `status`, then emits `whatsapp_file_status` to
  the workspace room. It stores nothing and logs nothing (the file name starts with the phone).
  An optional `thumb` (WhatsApp's base64 JPEG preview) is passed on only if it starts with `/9j/`
  and is at most 33,000 characters.
  Contract: [`docs/contracts/whatsapp-file-status.md`](../../docs/contracts/whatsapp-file-status.md).
