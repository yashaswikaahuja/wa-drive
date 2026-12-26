# @cybercontrol/backend-core



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-core` (library)
- **Department:** backend
- **Depends on:** no other workspace packages
- **Used by:** `apps/backend`, `packages/backend-address`, `packages/backend-auth`, `packages/backend-communications`, `packages/backend-customers`, `packages/backend-dashboard`, `packages/backend-documents`, `packages/backend-drive`, `packages/backend-forms`, `packages/backend-jobs`, `packages/backend-operations`, `packages/backend-operator-mcp`, `packages/backend-owner`, `packages/backend-process`, `packages/backend-realtime`, `packages/backend-upload`, `packages/backend-users`, `packages/backend-whatsapp`
- **Entry points:** `.`, `./vendor`
- **Scripts:** `build`, `test`
- **Source folders:** `src/types/`
<!-- generated:end -->

## Purpose and rules

Shared plumbing for every `backend-*` package: env config (`config.ts`), the Postgres pool and
activity log (`db.ts`), auth helpers (`auth.ts`), and the SQL migration runner (`migrations.ts`).

`createPool()` attaches an `'error'` listener that logs `[DB] idle client error`. An idle client
dropped by a Postgres restart emits that event. Without a listener it is an uncaught exception,
and the hub exits on those. A pool you create yourself needs the same listener.

Migration runner (`runMigrations(client, { dir, log })`, called by `apps/backend/src/migrate.ts`):
- It needs one connection, not the pool, because it holds `pg_advisory_lock` for the whole run.
- Files in `<dir>/baseline.txt` are never executed. Every other `*.sql` must be
  `NNN_name.sql` with a number above the highest baseline number; any bad name, a reused
  number, `BEGIN`/`COMMIT` or `CONCURRENTLY` fails the whole run before the database is touched.
- Pending files run in number order, each in its own transaction, and are recorded in
  `schema_migrations` with a sha256. A failing file is rolled back and stops the run. A changed
  or missing applied file only logs a warning.
- A database without `public.workspaces` is skipped: the baseline schema has not been applied.

Secrets (`secrets.ts`): `JWT_SECRET`, `JWT_REFRESH_SECRET` and `WA_SECRET` go through
`resolveSecret(name, devDefault)`. With `NODE_ENV=production` a missing value, or one listed in
`PUBLISHED_SECRETS` (values printed in this repo), throws at import and the backend does not start.
The error names the variable, never the value. Outside production the dev default is used, so
local runs and tests need no setup. Add a value to `PUBLISHED_SECRETS` whenever one appears in docs.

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

Log helpers (`logSafe.ts`). Logs must not carry customer data, so backend packages log these
instead of raw values:
- `maskPhone(v)` → `***2901` (last 4 digits only).
- `redactDigits(text)` masks every run of 7+ digits in free text, such as an error message.
- `fileExt(name)` → `jpg`. WhatsApp file names start with the sender's phone, and operator file
  names often hold the customer's name, so log the extension and the file id, never the name.
- Never log customer names.

This package must not import any other workspace package.
`WORKER_SECRET` was removed from `config.ts`: its only user was the Socket.IO worker relay in
backend-realtime, which no worker used. Worker calls are checked against `WA_SECRET`.
