# @cybercontrol/wa-resolver

wwebjs LID→phone resolver + contact/DP/OTP sender

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/wa-resolver` (library)
- **Department:** whatsapp
- **Depends on:** no other workspace packages
- **Used by:** `apps/whatsapp-resolver`
- **Entry points:** `.`, `./create-app`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Secret:** every route checks `x-service-secret` against `SERVICE_SECRET`, or `WA_SECRET` when
  that is unset. It must equal the hub's `WA_SECRET`. With `NODE_ENV=production` a missing or
  published value (`wa-service-secret-2024`, ...) stops startup (`src/config.ts`). This matters
  because `/send` sends WhatsApp messages and OTPs from the platform number.
- **whatsapp-web.js** is `^1.34.8` (locked at 1.34.8), the version the resolver image already ran:
  the image used to `npm install` the newest match while the lockfile still said 1.34.7. The image
  now installs from `pnpm-lock.yaml`.
- **Browser restart** (`src/client.ts`): Chromium can die while WhatsApp stays linked. wwebjs then
  emits no `disconnected`, `/health` kept saying `connected: true`, and every lookup failed with
  `Runtime.callFunctionOn timed out` (2026-12-03, after a kernel OOM kill at 06:08 UTC, for about
  8 hours). The client now restarts the browser when it exits, when the page crashes, or after 3
  lookups in a row fail with a browser-level error (timed out, Target closed, Protocol error, ...).
  Routes report each lookup with `resolver.noteResult(err?)` (`/resolve`, `/resolve-bulk`, `/dp`,
  `/contact` and `/send`, on success and on failure). A success on any of them resets the count,
  and errors such as "number not on WhatsApp" are not counted. A browser-level error in the
  contact or profile-picture enrichment of `/resolve` and `/contact` is reported even when the
  response still returns partial data (`isBrowserFailure` in `client.ts`). During the restart `/health` says
  `connected: false` and routes answer 503. `LocalAuth` keeps the login, so no QR scan is needed.
