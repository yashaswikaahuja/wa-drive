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
- **Sending for the Hub tools** (`src/send.ts`, exported `whatsappSender`, `createSender`):
  `sendText(ws, phone, message)` and `sendFile(ws, phone, { buffer, fileName, mimeType, caption })`
  through the workspace's instance (`waBase`, sticky shard). A 10-digit number gets India's 91;
  text at most 2000 characters, files at most 16 MB (whatsapp-service `POST /sessions/:id/send-file`).
  Answers `{ ok }` or a code (`not_connected`, `send_failed`, `too_large`, `invalid_arguments`).
  Logs masked phones only, never the text or file name. `POST /api/whatsapp/send` is unchanged.
  Used by the Hub tools `hub_send_whatsapp` / `hub_send_file` (backend-operator-mcp).

- **Sender options** (`createSender(waBase, { exact, guardDuplicates, timeoutMs })`, `src/send.ts`):
  `whatsappSender`, used only by the Hub tools, sets `exact` (a 10-digit number is refused instead
  of getting 91: no country guessing) and `guardDuplicates` (the same text, or the same file and
  caption, to the same number within 10 minutes is `duplicate`; a failed send does not count, a
  `send_unknown` does). Every send has a 20 s timeout: a timeout is `send_unknown` (it may have
  gone), not `send_failed`, so a caller does not retry blindly. Kept in memory by hash, never the
  text. Test: `src/send.test.ts` (fake whatsapp-service).
- **Send failures are logged** (`src/send.ts`): `[WhatsApp] send to ***<last 4> via <instance host> not`n  sent: <code> (HTTP <status>: <masked reason>)`, or the network error code. The debug-logs workflow`n  (`aws-mvp-debug-logs.yml`) prints these lines and the whatsapp-service ones for the last 24 h.
- **`not_on_whatsapp`** (`src/send.ts`): whatsapp-service's 400 `Not on WhatsApp` (the number has no
  account) is its own code, passed on by `hub_send_whatsapp` / `hub_send_file`.
