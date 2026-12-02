# @cybercontrol/backend-core



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-core` (library)
- **Department:** backend
- **Depends on:** no other workspace packages
- **Used by:** `apps/backend`, `packages/backend-address`, `packages/backend-auth`, `packages/backend-communications`, `packages/backend-customers`, `packages/backend-dashboard`, `packages/backend-documents`, `packages/backend-drive`, `packages/backend-forms`, `packages/backend-jobs`, `packages/backend-operations`, `packages/backend-owner`, `packages/backend-process`, `packages/backend-realtime`, `packages/backend-upload`, `packages/backend-users`, `packages/backend-whatsapp`
- **Entry points:** `.`, `./vendor`
- **Scripts:** `build`, `test`
- **Source folders:** `src/types/`
<!-- generated:end -->

## Purpose and rules

Shared plumbing for every `backend-*` package: env config (`config.ts`), the Postgres pool and
activity log (`db.ts`), auth helpers (`auth.ts`), and the SQL migration runner (`migrations.ts`).

Migration runner (`runMigrations(client, { dir, log })`, called by `apps/backend/src/migrate.ts`):
- It needs one connection, not the pool, because it holds `pg_advisory_lock` for the whole run.
- Files in `<dir>/baseline.txt` are never executed. Every other `*.sql` must be
  `NNN_name.sql` with a number above the highest baseline number; any bad name, a reused
  number, `BEGIN`/`COMMIT` or `CONCURRENTLY` fails the whole run before the database is touched.
- Pending files run in number order, each in its own transaction, and are recorded in
  `schema_migrations` with a sha256. A failing file is rolled back and stops the run. A changed
  or missing applied file only logs a warning.
- A database without `public.workspaces` is skipped: the baseline schema has not been applied.

Auth helpers:
- `authMiddleware` accepts Hub login JWTs only. It refuses MCP tokens (403) and purpose tokens (401).
- `requireRole(...roles)` runs after `authMiddleware`.
- `requireWorkerSecret` guards calls from the WhatsApp worker. It compares `x-worker-secret`
  (or the older `x-service-secret`) with `WA_SECRET` in constant time. Mount it before any body
  parser, so an unauthenticated upload is refused before it is read.
- `signPurposeToken(purpose, payload, ttl)` / `verifyPurposeToken(token, purpose)` make short-lived
  single-purpose tokens, such as the Google Drive OAuth `state`. The payload must not use
  `workspaceId` or `userId`; those claim names would make the token pass as a login in
  extension-service and Socket.IO, which share `JWT_SECRET`.
- `secretsMatch(given, expected)` is the constant-time compare. An empty value never matches.

This package must not import any other workspace package.
