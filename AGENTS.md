# CyberControl monorepo (owner copy)

Turborepo with product surfaces in `apps/` and libraries in `packages/`. Developers and their agents work in department repos exported from this one, never here.
Start with `docs/REPO-MAP.md` for the system picture and `architecture/` for the normative contracts.

## Departments

| Department | Scope |
|------------|-------|
| frontend | Operator web app (cafe UI), landing site, and the in-app file viewer/print tools. |
| backend | Hub API: auth, customers, documents, drive, forms, jobs, WhatsApp orchestration, realtime. |
| extension | Chrome MV3 extension: page perception and form execution. Eyes and hands only, no business planning. |
| extension-service | Server brain: fill planning, knowledge engine, learning, AI mapper, WSS server for the extension. |
| whatsapp | WhatsApp workers: Baileys multi-tenant session service and the LID resolver. |

Owner-only (never exported): `apps/owner-panel`, `apps/cyb-cli`, and `.github`, `deploy`, `nginx`, `architecture`, `corpus`, `extension-legacy-best`, `extension-dev`, `scripts`, `tools`, `docker-compose.yml`, `docker-compose.api.yml`, `docker-compose.frontend.yml`, `docker-compose.override.yml`, `docker-compose.wa.yml`, `.devcontainer`, `RELEASE.md`, `ROADMAP.md`, `ARCHITECTURE.md`.

## Packages

| Path | Department | Purpose |
|------|------------|---------|
| `apps/backend` | backend | CyberControl API hub (no WhatsApp/Puppeteer) |
| `apps/cyb-cli` | owner-only | CyberControl operator CLI - browser login, sessions, live fill reports |
| `apps/extension` | extension | CyberControl Chrome MV3 extension (eyes + hands). Depends on @cc/* workspace packages; this package is the load root + generated *-bundle.js output. |
| `apps/extension-service` | extension-service | Standalone API for the Chrome extension - profiles, mappings, adapters |
| `apps/frontend` | frontend |  |
| `apps/landing` | frontend |  |
| `apps/owner-panel` | owner-only | Tailnet-only owner control panel for CyberControl. Talks to the owner API on the VM's tailscale IP. |
| `apps/whatsapp-resolver` | whatsapp | CyberControl WhatsApp LID resolver (thin entry). Logic in @cybercontrol/wa-resolver. |
| `apps/whatsapp-service` | whatsapp | CyberControl WhatsApp Baileys worker (thin entry). Logic in @cybercontrol/wa-service + wa-auth. |
| `packages/backend-address` | backend |  |
| `packages/backend-auth` | backend |  |
| `packages/backend-communications` | backend |  |
| `packages/backend-core` | backend |  |
| `packages/backend-customers` | backend |  |
| `packages/backend-dashboard` | backend |  |
| `packages/backend-documents` | backend |  |
| `packages/backend-drive` | backend |  |
| `packages/backend-forms` | backend |  |
| `packages/backend-jobs` | backend |  |
| `packages/backend-operations` | backend |  |
| `packages/backend-operator-mcp` | backend |  |
| `packages/backend-owner` | backend |  |
| `packages/backend-process` | backend |  |
| `packages/backend-realtime` | backend |  |
| `packages/backend-upload` | backend |  |
| `packages/backend-users` | backend |  |
| `packages/backend-whatsapp` | backend |  |
| `packages/cc-background` | extension | CyberControl service worker modules - all background.ts logic |
| `packages/cc-drivers` | extension | CyberControl browser action drivers - dispatch, DOM, input, select, interaction |
| `packages/cc-executor` | extension | CyberControl fill executor - sequential kernel + capability modules |
| `packages/cc-extractor` | extension | CyberControl form extractor - DOM scan, fingerprint, correction observer |
| `packages/cc-mapper` | extension | CyberControl field mapper - fuzzy match, rule engine wiring, AI match (TypeScript) |
| `packages/cc-mapper-core` | extension | Types, field identity, DOB split, mapping relations and option-persist rules the extension mapper (@cc/mapper) builds on |
| `packages/cc-orchestrator` | extension | CyberControl fill orchestrator - sequential kernel + ActionPlan paths |
| `packages/cc-plugins` | extension | CyberControl autofill plugins - keystroke, cascade-select, ng-dropdown, button-click |
| `packages/cc-shared` | extension | CyberControl shared utilities - DOM utils, LLM client, option match, network idle |
| `packages/cc-wss` | extension | CyberControl service-worker WSS client - reconnect, session, ws-client |
| `packages/media-tools` | frontend | Photos desk: Photo Editor, Print Doc, PDF Tools, scan, and Aadhaar layout |
| `packages/media-viewer` | frontend | Photos-style media viewer overlay (images + Mozilla PDF.js) for Hub File Manager and WhatsApp Documents |
| `packages/svc-ai-mapper` | extension-service |  |
| `packages/svc-fill-planner` | extension-service |  |
| `packages/svc-knowledge` | extension-service |  |
| `packages/svc-learning` | extension-service |  |
| `packages/svc-mapping-core` | extension-service | extension-service's own copy of the DOB split, mapping relation and option-persist rules (types and field identity included). Independent of the extension's @cc/mapper-core: changes here do not reach the extension. |
| `packages/svc-runtime` | extension-service |  |
| `packages/svc-session` | extension-service |  |
| `packages/svc-shared` | extension-service | Tiny shared helpers for svc-* packages (ws-bridge factory) |
| `packages/svc-teach` | extension-service |  |
| `packages/wa-auth` | whatsapp | Postgres-backed Baileys auth state + file→DB session migration |
| `packages/wa-resolver` | whatsapp | wwebjs LID→phone resolver + contact/DP/OTP sender |
| `packages/wa-service` | whatsapp | Baileys multi-tenant WhatsApp service runtime (sessions, media, parent bridge, HTTP) |

## Department repos

```sh
node tooling/departments/check.mjs                      # manifest and isolation checks
node tooling/departments/readmes.mjs                    # create/refresh package READMEs
node tooling/departments/index.mjs                      # regenerate this file
node tooling/departments/export.mjs <dept|all> --out <dir> --git   # clean snapshot, no history, nothing pushed
```

## Working rules

These apply to every developer and every AI agent working in this repo.

### Read before you edit
1. Read this file, then the `README.md` of the package you are changing. Do not read other packages unless a contract below requires it.
2. Before using a function, type or file you have not seen, look it up. Do not guess names or signatures.

### Definition of done
A change is not finished until its documentation is updated in the same change:

| You changed | Update |
|-------------|--------|
| Public exports, scripts or behaviour of a package | that package's `README.md` ("Purpose and rules" section; the generated block refreshes itself) |
| A contract with another department (HTTP, WSS, shared types) | `docs/contracts/` and the README of the package that owns the contract |
| Added or removed a package | the package table in this file (`node tooling/departments/readmes.mjs`) |
| A table you own (new table, column or index) | a new migration file in your repo, never an edit to an applied one |
| A decision future developers would ask "why" about | a short note in `docs/decisions/` |
| Work you could not finish | `docs/handoff/<issue-number>.md`: done, left, branch, gotchas |

CI fails a pull request that changes a package's `src/` or `package.json` without touching its `README.md`. If the change truly has no documentation impact, put `no-doc-impact: <reason>` in the pull request description.

### Boundaries
- Stay inside this repo. Never import from, copy from, or describe code of another department. If you need something from them, open an issue describing the contract you need.
- Do not edit the generated block of a README by hand. Edit the text outside it.
- The browser extension observes and acts. Planning, mapping, knowledge and learning live on the server.

### How your changes reach production
- This repo is a copy of part of a private repository. `main` is written only by the sync bot; do not push to it.
- Work on a branch and open a pull request against `main`. When it is ready, add the `import` label. The sync bot copies the files you changed inside your own packages into a pull request in the private repository, where it is reviewed.
- Do not merge your pull request here. After the private pull request is merged, the change comes back to `main` with the next sync and you can close yours.
- Only files inside this department's packages are imported. Changes to generated files (`AGENTS.md`, the root `README.md`, `db/`, CI, root config) are ignored, so ask for those in the pull request description.

### Database
- Each department has its own PostgreSQL database (see the Database section of this file). Create or alter only tables listed as yours.
- Tables of other departments live in their databases. Their definitions are in `db/shared-schema/` only so you can run locally. Never edit those files, and do not expect to join across databases. Read or write another department's table only if the Database section grants that access.
- Need data or a column from another department? Open an issue with the contract you need.

### Safety
- Never commit secrets, `.env` files, customer data, or identity numbers (Aadhaar, PAN, phone). Use `.env.example` for names only.
- Never put customer data in logs, docs, handoff notes or test fixtures.
- Do not run destructive commands (force push, hard reset, dropping data) without being asked.

### Keep context small
- Prefer a symbol search or a README over reading whole files.
- Summarise long tool output instead of pasting it into notes.
