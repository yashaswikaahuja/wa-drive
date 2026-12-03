# @cybercontrol/wa-auth

Postgres-backed Baileys auth state + file→DB session migration

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/wa-auth` (library)
- **Department:** whatsapp
- **Depends on:** no other workspace packages
- **Used by:** `apps/whatsapp-service`, `packages/wa-service`
- **Entry points:** `.`, `./postgres`, `./migrate-files-to-db`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Baileys `proto`:** app-state sync keys (contacts, chat settings) are rebuilt with
  `proto.Message.AppStateSyncKeyData`. `resolveProto` takes `proto` from the named export (the ESM
  build that `npm install` puts in the whatsapp-service image) or from the default export (the CJS
  build in the workspace lockfile). Reading only the default export left it undefined in
  production, and every app-state sync failed. Tested in `src/postgres.test.ts`.
- `baileys` is pinned to exactly `6.7.24`, the version the images run. A `^6.7.x` range also
  matches 6.17.16, a deprecated release affected by GHSA-qvv5-jq5g-4cgg; do not widen it.
- **Write queue:** every read and write for a workspace runs through `runLocked`, one at a time,
  so two Signal key updates never overlap. `drainAuthWrites()` resolves once every queue is empty,
  including work queued while it waits, and a failed write does not block it. wa-service calls it
  on shutdown after closing the sockets and before `pool.end()`.
