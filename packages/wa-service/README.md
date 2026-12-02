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

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Secret:** `SERVICE_SECRET` guards this service's HTTP routes and is sent as `x-worker-secret`
  on uploads, events and heartbeats to the hub. It falls back to `WA_SECRET` (the AWS compose sets
  only that) and must equal the hub's `WA_SECRET`. With `NODE_ENV=production` a missing or
  published value stops startup (`src/secret.ts`, tested in `src/secret.test.ts`).
