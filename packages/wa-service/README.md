# @cybercontrol/wa-service

Baileys multi-tenant WhatsApp service runtime (sessions, media, parent bridge, HTTP)

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/wa-service` (library)
- **Department:** whatsapp
- **Depends on:** `packages/wa-auth`
- **Used by:** `apps/whatsapp-service`
- **Entry points:** `.`, `./create-app`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

- **Send a file** (`POST /sessions/:workspaceId/send-file`, `routes.ts`): `{ phone, fileName, mimeType, dataBase64, caption? }` from the hub (the Hub tool `hub_send_file`). An image (jpeg, png, webp) goes as a photo, anything else as a document with its name; at most 16 MB of file. This route parses its own 24 MB JSON body; every other route keeps the 100 kB parser (`jsonExceptSendFile` in `createApp.ts`). Nothing about the file or caption is logged. Test: `src/send-file.test.ts`.
_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Process lifecycle** (`src/lifecycle.ts`, `installProcessHandlers({ stop })`, called by the
  app entry before `start()`):
  - An unhandled rejection is logged with its stack and the worker keeps running. The same
    message is logged once per minute, and repeats are counted. Baileys 6.7.24 decodes frames
    in a promise nobody awaits. One frame that failed to decrypt ("Unsupported state or unable
    to authenticate data") used to stop Node 20 and drop every cafe's session (three times on
    2026-12-03). The affected socket stops receiving frames, so Baileys' keep-alive closes it as
    `connectionLost` and `session.ts` reconnects it.
  - An uncaught exception is logged with its stack, `stop()` runs, and the worker exits 1.
    Docker restarts it.
  - SIGTERM/SIGINT run `stop()` and exit 0, within 8 s at most. Without a handler, Node as PID 1
    ignored `docker stop` for 10 s and was then killed.
  - `stop()` (returned by `createApp`) runs in this order:
    1. stop the heartbeat;
    2. `closeAllSockets()` from `session.ts` ends every WhatsApp socket without logging it out.
       `replacing` makes the close handler skip reconnects and hub notifications. It also sets
       `shuttingDown`, so `startSession()` creates no socket after this point, including a start
       request that was still awaiting the auth state;
    3. close the HTTP server;
    4. `drainAuthWrites()` from `@cybercontrol/wa-auth` waits for queued creds and key writes;
    5. `pgPool.end()`.

    A Signal key write lost at shutdown would leave stale auth state for the next start. The next
    process resumes from the saved auth state, so no QR scan is needed.
  - The auth pool has an `'error'` listener (`src/config.ts`). An idle client dropped by a
    Postgres restart used to be an uncaught exception.
- **Failed starts are retried** (`createStartRetrier` in `src/start-retry.ts`, used by `session.ts`). A
  reconnect, or a boot resume (`startSessionRetrying`, used by the heartbeat), can fail before a
  socket exists, for example when the saved login cannot be read because Postgres is down or the
  box is overloaded. Such a start is tried again after 10 s, 20 s, 40 s and so on, at most 5 min
  apart, until it works. The log line is `Reconnect failed: <error> (retry N in Ns)`. Before this,
  the failure was logged once and nothing tried again: on 23-25 Dec 2026 one cafe was offline for
  17 h and then 23 h, until someone opened its WhatsApp page. `stopSession` and `closeAllSockets`
  cancel a pending retry and bump the workspace's generation, so an attempt already running when
  the cafe stopped WhatsApp fails without scheduling another one (it used to start the workspace
  again on its own). Tested in `src/start-retry.test.ts`.
- **Secret:** `SERVICE_SECRET` guards this service's HTTP routes and is sent as `x-worker-secret`
  on uploads, events and heartbeats to the hub. It falls back to `WA_SECRET` (the AWS compose sets
  only that) and must equal the hub's `WA_SECRET`. With `NODE_ENV=production` a missing or
  published value stops startup (`src/secret.ts`, tested in `src/secret.test.ts`).
- **Logging:** `docker compose logs` and CI job output must not hold customer data. Log phones,
  LIDs and JIDs through `src/log-safe.ts` (`maskPhone` → `***2901`, `maskJid` → `***0123@lid`),
  and never log contact or push names or file names (they start with the sender's phone).
  `src/log-safe.test.ts` scans every `console.*` call in `session.ts` and fails on a raw
  `phone`, `lidNum`, `senderJid`, `rawJid`, `pushName`, `fileName` or contact-name value.
  This helper is a copy of backend-core's on purpose: the whatsapp department does not import
  backend packages.
- **Upload outbox** (`src/outbox.ts`, tested in `src/outbox.test.ts`): Baileys acks a message
  before we handle it, so WhatsApp never sends it again. A media upload the hub does not take
  (no response, timeout after 120 s, 5xx, 401 such as "Not connected to Drive", 429) is written to
  `UPLOAD_OUTBOX_DIR` (default `./upload_queue`, the image's `/app/upload_queue` volume) and
  retried every 30 s with backoff (30 s, 1, 2, 4 … up to 30 min). A 400/404/413 is final.
  Files are dropped after `UPLOAD_OUTBOX_MAX_DAYS` (7) or, oldest first, when the queue passes
  `UPLOAD_OUTBOX_MAX_MB` (1024). The queue survives restarts.
- **File names are stable per message:** `<phone>_<sent ms>_<last 8 of message id>.<ext>`, so a
  retry carries the same name and the hub skips one it already stored.
- **Baileys version:** pinned to exactly `6.7.24` (same in `wa-auth` and `apps/whatsapp-service`).
  `^6.7.x` also matches 6.17.16, a deprecated release affected by GHSA-qvv5-jq5g-4cgg (message
  spoofing). Upgrade all three together.
- **WhatsApp Web version** (`src/wa-version.ts`, tested in `src/wa-version.test.ts`): WhatsApp
  closes every connect from a client version it considers too old with status 405. The version
  comes from `web.whatsapp.com/sw.js` first, then the Baileys repo, then the last one that worked;
  a result with `isLatest: false` is never used (Baileys returns its stale bundled version that
  way, without throwing). One fetch is shared by all sessions for an hour; a 405 forces a new one
  (at most once a minute). `WA_WEB_VERSION=2.3000.<n>` overrides it in an emergency.
- **No WebSocket endpoint.** QR codes and connection status reach the hub only through
  `notifyParent` (HTTP with the worker secret). The old `/ws?workspaceId=` endpoint had no auth and
  streamed a cafe's live QR and phone to anyone who could reach port 3100; nothing connected to it.
- **Media download** (`src/media.ts`, tested in `src/media.test.ts`): `downloadMedia` passes the
  socket's `updateMediaMessage` to Baileys as `reuploadRequest`, so when WhatsApp's CDN answers
  404/410 the sender's phone is asked to upload the file again. Three attempts (2 s, 4 s apart);
  an empty buffer counts as a failure. A failure is logged with its reason (`Media download failed
  after 3 attempts (.jpg from ***2901): ... (HTTP 410)`, URLs removed, digit runs masked). The
  message is still skipped then: Baileys has already acked it, and the outbox only covers the
  upload to the hub.
- **File status** (`session.ts`, `fileStatus`): once the sender's phone is known, before the
  contact lookups and the download, the worker sends `notifyParent(..., 'file_status',
  { phone, fileName, senderName, status: 'downloading' })`, so the Hub chat shows a "Receiving…"
  card at once. After that it sends `waiting` when the outbox queued the upload, or `failed` when
  the download failed, the outbox dropped the file or the upload threw. The outbox's `onDrop`
  option reports a queued file it later gives up on (age, queue full, Hub refused it, spool file
  lost), and `session.ts` sends `failed` for it. The `downloading` event also carries WhatsApp's
  own small preview as `thumb` (`getThumbFromMsg` in `media.ts`: `jpegThumbnail`, JPEG only,
  24 KB at most). Not awaited. `fileName` is
  the upload's name. Contract:
  [`docs/contracts/whatsapp-file-status.md`](../../docs/contracts/whatsapp-file-status.md).
- **Ignored chats** (`isIgnoredChat` in `src/media.ts`): messages from WhatsApp channels
  (`@newsletter`) and status updates (`@broadcast`) are dropped before anything else. They are not
  customers, a linked device cannot download their media ("Cannot derive from empty media key"),
  and each one used to cost a resolver lookup. Groups (`@g.us`) are still handled.
- **Images and PDFs only** (`isImageOrPdfDocument` in `src/media.ts`): photos, and documents whose
  mimetype is PDF or an image (or, with no or a generic mimetype, a `.pdf`/`.jpg`/`.png`/`.webp`/
  `.heic` name). Word, Excel, zip, apk and other files are not downloaded.
- **Send failures are logged** (`safeSendError`, `logSendFailure` in `src/routes.ts`): a failed `/send` or`n  `/send-file` logs `[WA:<ws8>] send failed to ***<last 4>@s.whatsapp.net: <reason>` and answers 500 with`n  the same masked reason (digit runs masked, WhatsApp's status code added). No session on this`n  instance is logged too (`no session on this instance`). Never the text or the file.
- **Sending to LID contacts** (`src/lid-store.ts`, Dec 2026): WhatsApp shows many contacts to a
  linked device only by a LID, and refuses a message to `<phone>@s.whatsapp.net` for them
  ("bad-request"). The service now keeps the phone -> LID link (table `workspace_wa_lids`, created
  if missing, and in memory): from a LID message whose phone the metadata or the resolver gave, and
  from contact sync. `/send` and `/send-file` use `resolveSendJid`: the saved LID, else the LID
  Baileys' `onWhatsApp` reports (then saved), else the phone JID. A number with no WhatsApp
  account answers 400 `Not on WhatsApp`; a failed or slow (8 s) lookup falls back to the phone JID.
  Each send logs `send to ***<last 4> via lid-saved | lid-lookup | phone`. Tests:
  `src/lid-store.test.ts`, `src/send-lid.test.ts`.
