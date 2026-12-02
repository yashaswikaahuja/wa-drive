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
