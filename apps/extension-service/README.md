# extension-service

Standalone API service that powers the Chrome AutoFill extension. Runs separately from the main hub so extension changes never risk breaking the dashboard.

**Layout:**

```text
index.js                 # process entry — imports engines via @cybercontrol/svc-* (location-independent)
dist/                    # generated deployable bundle (pnpm build); vendors svc packages under node_modules
src/
  http/                  # auth middleware + Express routes
  ws/                    # WSS server, handlers, fill over socket
  db/                    # Postgres pool + store helpers
scripts/                 # migrators / seed (one-shots)
migrations/              # SQL
```

Engines live in workspace packages (`packages/svc-*`, published later as `@cybercontrol/svc-*`), same pattern as backend’s `@cybercontrol/backend-*` imports. Do **not** use relative `../packages/...` paths from this service.
Repo map: `docs/REPO-MAP.md`.

## What it serves

| Path | Purpose | Auth | Storage |
|------|---------|------|---------|
| `GET  /api/profiles` | List profiles for the JWT's workspace (used by extension popup) | Bearer JWT | DB `profiles` table |
| `GET  /api/profiles/:id` | Full profile with `data` JSONB (used by autofill) | Bearer JWT | DB `profiles` |
| `GET  /api/mappings/:formKey` | Saved field → profileKey mappings | Bearer JWT | `data/form_mappings.json` |
| `POST /api/mappings/:formKey` | Update mapping confidence stats | Bearer JWT | `data/form_mappings.json` |
| `PATCH /api/mappings/:formKey/:label` | Admin page: set one field's mapping (`source: manual`). Also adds it to the workspace's semantic memory, or rejects it there when the profile key is cleared (#367) | Bearer JWT | `form_mappings` + `mapping_memory` |
| `DELETE /api/mappings/:formKey/:label` | Admin page: remove one mapping. Also rejects it in semantic memory | Bearer JWT | `form_mappings` + `mapping_memory` |
| `GET  /api/adapters` | All site adapters | Bearer JWT | `data/adapters.json` |
| `GET  /api/adapters/:hostname` | Adapters for a hostname | Bearer JWT | `data/adapters.json` |
| `POST /api/adapters/:hostname` | Save/update an adapter (component selectors) | Bearer JWT | `data/adapters.json` |
| `PATCH /api/adapters/:hostname/:componentClass` | Update success/failure stats | Bearer JWT | `data/adapters.json` |
| `DELETE /api/adapters/:hostname/:componentClass` | Remove an adapter | Bearer JWT | `data/adapters.json` |
| `GET  /health` | Health check | none | — |

Hub operator tools (`hub_*`, ADR-0015, contract `docs/contracts/operator-mcp.md`): `src/http/hub-tools.ts` lists the Hub's tools (`GET /api/operator-mcp/tools` on `HUB_ORIGIN`, cached 5 min, only well-formed `hub_` names, never replacing a browser tool) after the browser tools, and forwards `hub_*` calls unchanged with the caller's own MCP token and `OPERATOR_MCP_SECRET`. Before each call it checks the MCP session is still active (`isMcpSessionActive`: not expired or removed). Without the secret no `hub_*` tool is listed and a call answers `hub_tools_unavailable`. Hub errors become tool errors (`rate_limited` with `retryAfterSec`, `tools_disabled`, `hub_unauthorized`, `hub_unavailable`). These tools do not need Chrome. Test: `src/http/hub-tools.test.ts`.

MCP browser tools (`src/http/mcp-rpc.ts`, run over the socket by `src/http/routes/browser-task.ts`) are documented in `docs/mcp-browser.md`. `list_files` with a `profileId` lists only that person's files; `includeUnsorted` (boolean) is passed through so the agent can list unsorted files after asking the operator. `upload_file` takes `fit` (boolean): by default the extension fits a Hub `fileId` to the box's printed rule through `/drive/download/:fileId?fit=1` (contract `docs/contracts/drive-download-fit.md`); only `fit: false` is forwarded, to place the stored file. An omitted `frameId` is sent as null (not frame 0), so the extension searches every frame for the box and its rule.

Browser task results (`browser_task_result` in `src/ws/handlers.ts`) are rebuilt from a fixed list of fields; anything not listed never reaches the MCP caller. `src/ws/task-result-extras.ts` adds bounded copies of `unsortedCount` and `otherPeopleCount` (`list_files`), the per-file `unsorted` marker, and `uploadRule` and `fit` (`upload_file`). Test: `src/ws/task-result-extras.test.ts`. A new field the extension reports must be added there to be seen. The tool text tells the agent to report `fit.notes` to the operator when `fit.ok` is false.

Fill review marks (roadmap 2.2): `buildFillMapping` (`src/ws/fill.ts`) reads the optional `profileMeta` on `fill_request` and calls `src/ws/fill-review.ts`. It returns `reviewKeys` (profile keys flagged `needsReview` or below confidence 0.7, plus their aliases and `-`/`_` spellings that have no value of their own) and adds `needsReview` + `reviewReason` to mapping entries the operator should check. Contract: `docs/contracts/fill-review-marks.md`. Test: `src/ws/fill-review.test.ts`.

Mapping backfill (`src/http/routes/label-mapper.ts`) and the knowledge seed
(`scripts/seed-knowledge.ts`) follow the extension's address levels: Anchal, Tehsil and Sub District
labels map to `sub_district`, Anumandal and Sub-Division to `sub_division`, a label naming the block
to `block`. Circle maps to nothing (it is the office to apply to). See
`docs/decisions/sub-district-vs-sub-division.md`.

## How requests reach this service

```
Browser (extension)
  └─ HTTPS GET https://api.cybercontrol.fun/api/profiles
      └─ nginx (GCP#1, port 443)
          └─ location /api/profiles { proxy_pass http://127.0.0.1:3300; }
              └─ extension-service (this service)
                  └─ Postgres (workspace-scoped)
```

Other paths (`/api/auth/*`, `/api/whatsapp/*`, `/api/customers/*`, etc.) continue to hit the main hub at port 3000.

## Local dev

```bash
cd extension-service
cp .env.example .env
# Edit .env — set DATABASE_URL + JWT_SECRET to match the hub
npm install
npm run dev
# now: curl http://localhost:3300/health
```

## Deployment (GCP#1)

```bash
# From local machine:
scp -r extension-service gcp-worker:/tmp/extension-service-new
ssh gcp-worker "sudo rm -rf /opt/extension-service && sudo mv /tmp/extension-service-new /opt/extension-service && cd /opt/extension-service && npm install --production && pm2 start index.js --name extension-service && pm2 save"
```

`.env` on GCP#1 lives at `/opt/extension-service/.env`. **Must contain:**
- `DATABASE_URL` (same value as `/opt/cybercontrol-hub/backend/.env`)
- `JWT_SECRET` (same value as the hub)

## Safety rules

1. **Don't add code to the main hub** that touches profiles/mappings/adapters. Edit this service.
2. **DATABASE_URL and JWT_SECRET must match the hub.** Mismatch = extension stops working.
3. **DATA_DIR survives deploys.** Don't accidentally delete `/opt/extension-service/data/*.json` — those are the learned mappings and adapters.
4. **Workspace isolation: profiles only.** Mappings + adapters are intentionally global (same site/form behaves the same for all operators).
5. **Every mapping and adapter route needs a cafe login** (`router.use(authMiddleware)`). The store is shared by all cafes, so an open write would let anyone change how every cafe's forms are filled. Callers in the extension send `Authorization: Bearer <token>`; the 5.91-era Teach adapter save and the unused correction observer do not, and now get 401.
6. **Never log secret material.** Startup logs say whether `JWT_SECRET` is set, not any part of it.
7. **Process lifecycle** (`index.ts`):
   - An uncaught exception is logged with its stack, and the service exits 1 after a graceful
     shutdown. Docker restarts it.
   - An unhandled rejection is logged with its stack, and the service keeps serving.
   - SIGTERM/SIGINT run `shutdown()` from `src/ws/server.ts`, which sends extensions
     `server_shutdown` and closes their sockets. Extensions go to Suspended and reconnect.
     Then the HTTP server and the pool close, and the service exits 0, within 8 s at most.
     Without a SIGTERM handler, `docker stop` waited 10 s and then killed the process.
8. **Customer values never leave in clear** (`src/privacy/redact.ts`, #466 F30 F55 S20):
   - `POST /api/sessions` stores `plannedValue`, `actualValue`, `value` and `typedValue` as their shape. Digits become `9` and letters `A`/`a`, so `15/08/1990` is stored as `99/99/9999`. A format or length mismatch can still be debugged.
   - MCP `fill` and `fill_form` results are masked (`XXXXXXXX1234`, `R****`) by `redactingRun` in `routes/mcp.ts`.
   - The server pipeline calls the browser runner directly, because it needs real read-back values to verify a fill. It masks its own results.
   - Sessions stored before this change keep clear values in the database. The owner panel shows them as shapes. A one-off backfill needs owner approval.

9. **Fills never teach themselves** (`src/mapping-trust.ts`, #466 S7 S8 S11 S21 S26):
   - `form_mappings` rows are trusted for planning only when a person set them (`source` `manual` from the owner panel PATCH, or `confirmed`).
   - Rows the runtime sync writes after a fill are stored as `agent` proposals. The sync can no longer set `manual` or `confirmed`.
   - `resolveSavedMappings` (`ws/fill.ts`) and `/api/semantic-map` ignore proposals. Confirmed rows are reused field by field, and the AI still sees every other field. `preferMapsOnly` and the whole-form `taught-form` skip are gone.
   - Borrowing from a sibling form needs both entries to carry the same `_meta.hostname` (S21).
   - The wrong rows already saved (IBPS `s_kpqbpc`, UKSSSC `s_43isit`) are `agent` rows, so they no longer affect fills. They stay visible for the owner.
   - `/api/semantic-map` logs every finished call (`sent`, `of`, `mapped`, `ms`, no values, S32).
10. **Workspace profile policy** (`setWorkspaceProfilePolicy`, `PATCH /api/privacy/profile-policy`, Settings -> "Let AI agents ask for customer profiles"): the values follow the INSERT's column order (`workspace_id`, `allow_mcp_profile_read`, `updated_by`). From #365 until Dec 2026 the user id went into the boolean column, so every save failed with `privacy_storage_error`. Test: `src/privacy/policy.test.ts`. In production `/api/privacy` also needs its nginx location on the AWS box (added Dec 2026 with `aws-mvp-nginx-route.yml`).
## Form-filling pipeline

`src/pipeline/` runs the fill loop on the server (`docs/decisions/form-fill-pipeline.md`): `read_form`, plan each box (a confirmed saved step for this workspace and form, else AI with the earlier unconfirmed proposal as a hint, else rules), compute values from the profile on the server (`relations.ts`), guard (no OTP/CAPTCHA/upload/submit/locked boxes, no value longer than its box, choices must match an option), `fill_form`, check the read-back, repair failed boxes once with the AI, return questions, and save what worked in `form_pipeline_plans` (migration `006`, ensured at boot by `ensurePipelineSchema`) as unconfirmed proposals.

- #466 rules in `planner.ts` `parsePlan` and `run.ts`:
  - A run never confirms its own steps, and stored skips are never reused (S33, S34).
  - A `constant` needs a form-derived `concept`. Anything about the person becomes `ask` (S28).
  - Dropdowns about the customer use the profile key with `identity` (S29, S36).
  - Native date boxes get `YYYY-MM-DD` (F64).
  - Every step names a `concept`. An `ask` carries an `askKind`.
  - Complete context (`form-context.ts`, S3 S4 S5 S6). Every AI request carries the form lines of the sections being decided and their neighbour sections (`form`; every section stays in `page.sections` with its box count, S39) plus full evidence for the boxes being decided (`boxes`). Sending the whole form with every batch cost 44,000 tokens for a 170-box form. Long option lists are summarised, never cut. Large forms go in batches of 40 by section. Every box must get a step: one re-ask, then `not_assessed`. The output budget is sized per batch. The result reports `context` coverage.
  - `email_part` relation (`local` / `domain`, F45): one email split over a user-name box and a domain dropdown (IBPS). Confirm Email elsewhere on the form still takes `identity`.
  - A planner that fails (credit limit, timeout) is reported as `the AI planner failed (<error>)` on each box, not as `no AI configured`. The planner stops sending batches 40 s after the run starts (`aiBudgetMs`); the rest are asked with `planning ran out of time`. The repair pass runs only within 50 s, so a run ends before nginx's 60 s default for `/api/browser-task` (S39).
  - Run trace (`src/trace.ts`, S39): each pipeline run, `/semantic-map` and `/fill-plan` call and WSS `fill_request` is saved to `pipeline_traces` (newest 20 per workspace): the extension requests and answers (`read_form` fields, `fill_form` results), every AI request and answer (through `setAiTap` in svc-ai-mapper), the plan and the result. Typed and planned values and screenshots are replaced by their length (`src/trace-scrub.ts`). Read it with `SELECT events FROM pipeline_traces WHERE workspace_id = '<id>' ORDER BY id DESC LIMIT 1`. Tests: `src/trace.test.ts`.
  - Tests: `src/pipeline/pipeline.test.ts`.

- Entry points: `POST /api/pipeline/run { profileId, tabId? }` (also at `/api/browser-task/pipeline/run`, which production nginx already forwards) and MCP tool `fill_pipeline`. Contract: `docs/contracts/fill-pipeline.md`.
- The AI gets labels, sections, options, max lengths and the shape of each profile value ("12 digits"), never values. Screenshots are added only when `PIPELINE_VISION_MODEL` names a vision model.
- Results carry masked values only. The pipeline never clicks or submits.
- Each run logs `[pipeline] run start` and `[pipeline] run done` (host, ok, error, box counts, ms; no values or labels). The diagnostics workflow `aws-mvp-ai-fill-logs.yml` prints these lines.
- A planned box the extension returned no record for is `failed` with the fill task's error, or `no_record` when the task reported none, never the generic "did not land" (#466 S38).
- After each run the pipeline records every box it saw, with its planned profile key, in the shared `form_mappings` document (`recordMappings` -> `mergeFieldSync` in `src/mapping-sync.ts`, the same merge `POST /api/mappings/:formKey` uses), keyed by the pipeline form key and field key. This keeps the Mappings panel growing now that popup Fill runs the pipeline (#466 S38). New rows are `agent` proposals (or `seed` without a key) and are not trusted for planning; owner rows (`manual`, `confirmed`) are not overwritten.
- One Mappings entry per form (`src/pipeline/mapping-link.ts`): a run links to the entry the extension names (`read_form` `semanticFormKey`, the in-page fill's `s_<hash>`) or else to the same-host entry sharing the most labels (at least 3 and half of the page). Each box is matched to a row by selector, then by a unique label. A row the owner set or confirmed (`manual`, `confirmed`) is applied without the AI; other rows with a profile key go to the AI as `previous` hints. The run records into that entry and those rows; it creates a new entry (key `semanticFormKey`, else the pipeline form key) only when none matches.
