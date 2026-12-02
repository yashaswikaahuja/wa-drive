# cybercontrol-backend

CyberControl API hub (no WhatsApp/Puppeteer)

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `cybercontrol-backend` (app)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-communications`, `packages/backend-documents`, `packages/backend-owner`, `packages/backend-operations`, `packages/backend-drive`, `packages/backend-auth`, `packages/backend-customers`, `packages/backend-dashboard`, `packages/backend-forms`, `packages/backend-jobs`, `packages/backend-process`, `packages/backend-upload`, `packages/backend-users`, `packages/backend-whatsapp`, `packages/backend-realtime`
- **Used by:** nothing in this repo
- **Entry points:** `dist/index.js`
- **Scripts:** `dev`, `build`, `start`, `typecheck`
- **Source folders:** `src/assets/`
<!-- generated:end -->

## Purpose and rules

The Hub API process. `src/index.ts` builds the pool, CORS, mounts the `backend-*` routers under
`/api`, starts Socket.IO and the background schedulers, and runs the separate tailnet-only
owner listener when `OWNER_PORT` is set. Business logic belongs in the packages, not here.

- AI provider keys never leave the server. `GET /api/settings/llm` and `/api/settings/groq-key`
  answer 410; they used to return the platform key to any logged-in user.
- `/api/worker/*` is for the WhatsApp worker only; each route checks `WA_SECRET`.
