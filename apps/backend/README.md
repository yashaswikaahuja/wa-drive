# cybercontrol-backend

CyberControl API hub (no WhatsApp/Puppeteer)

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `cybercontrol-backend` (app)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-communications`, `packages/backend-documents`, `packages/backend-owner`, `packages/backend-operations`, `packages/backend-operator-mcp`, `packages/backend-drive`, `packages/backend-auth`, `packages/backend-customers`, `packages/backend-dashboard`, `packages/backend-forms`, `packages/backend-jobs`, `packages/backend-process`, `packages/backend-upload`, `packages/backend-users`, `packages/backend-whatsapp`, `packages/backend-realtime`
- **Used by:** nothing in this repo
- **Entry points:** `dist/index.js`
- **Scripts:** `dev`, `build`, `start`, `typecheck`
- **Source folders:** `src/assets/`
<!-- generated:end -->

## Purpose and rules

- `/api/operator-mcp` mounts `@cybercontrol/backend-operator-mcp` (Hub tools for the cyb-ext MCP server, ADR-0015). It needs `OPERATOR_MCP_SECRET`, shared only with extension-service; unset, every call is refused. Migrations `029_operator_mcp.sql` and `030_operator_mcp_review_grants.sql` add its settings, audit and review-grant tables; `031_operator_mcp_audit_details.sql` adds the audit's `details` (ids and counts from the write tools). `/api/ai-apps` (same package) is the Settings -> AI apps API for the web app. The write tools' work is passed in here: `operatorMcpRoutes({ moveFiles: moveFilesToPerson, deletePerson: deleteEmptyPerson })` from `@cybercontrol/backend-customers`.

The Hub API process. `src/index.ts` builds the pool, CORS, mounts the `backend-*` routers under
`/api`, starts Socket.IO and the background schedulers, and runs the separate tailnet-only
owner listener when `OWNER_PORT` is set. Business logic belongs in the packages, not here.

- AI provider keys never leave the server. `GET /api/settings/llm` and `/api/settings/groq-key`
  answer 410; they used to return the platform key to any logged-in user.
- `/api/worker/*` is for the WhatsApp worker only; each route checks `WA_SECRET`.
- **Process lifecycle** (end of `src/index.ts`):
  - An uncaught exception is logged with its stack, and the hub shuts down and exits 1. Docker
    (`restart: unless-stopped`) starts a clean process. Until 2026-12 these were logged as one
    line and ignored, which left the process running in an unknown state.
  - An unhandled rejection is logged with its stack, and the hub keeps serving.
  - SIGTERM/SIGINT shut down gracefully and exit 0. `io.close()` disconnects Socket.IO clients
    (they reconnect) and closes the HTTP server. The owner listener closes at the same time. Both
    wait for their requests in flight, then the pool closes. If that takes more than 8 s, the hub
    exits anyway. Without a SIGTERM handler, `docker stop` waited 10 s and then killed the process.

### Database migrations

`entrypoint.sh` runs `dist/migrate.js` before the API starts. If a migration fails, the
container exits instead of starting new code on an old schema, and the deploy health check
rolls back. Locally, run `pnpm --filter cybercontrol-backend migrate` after a build.

- The files listed in `migrations/baseline.txt` were applied by hand before the runner existed.
  The runner never executes them. A new database still gets them from
  `scripts/apply-local-migrations.sh`. Until that has run (no `workspaces` table), the runner
  skips the database.
- A new migration is a new file `migrations/NNN_name.sql`, numbered above every baseline file
  (the next free number is 029). Never edit a file that has shipped; add another one.
- Each file runs once, inside its own transaction, and is recorded in `schema_migrations`. So a
  file must not contain `BEGIN`/`COMMIT` or `CREATE INDEX CONCURRENTLY`; the runner refuses it.
- A rollback starts the previous image on the new schema. Keep migrations additive (new tables,
  nullable or defaulted columns) so the previous release still works.
- `SKIP_MIGRATIONS=1` starts the API without migrating; use it only to get a broken box up.
