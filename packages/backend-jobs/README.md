# @cybercontrol/backend-jobs



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-jobs` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-realtime`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Realtime:** `job:<id>:dispatched` and `job:<id>:progress` go to the caller's workspace room
  only (`io.to(req.user.workspaceId)`). They used to go to every connected cafe.
- **A job's person is the workspace's** (Dec 2026): `POST /jobs` (`createJob`) refuses a
  `profileId` that is not an active person of the caller's workspace (404 `Person not found`) and
  an unknown or inactive service (400 `Unknown service`; it used to be a 500). The list and
  dispatch join the person with `p.workspace_id = j.workspace_id`. Before, a job could name another
  cafe's profile, and dispatch returned that profile's saved values.
- **Jobs as functions** (`src/jobs.ts`, exported): `createJob`, `updateJobStatus` (returns the
  previous status, read under a row lock), `listJobs` (ids, statuses and services only),
  `listServices`. Used by the routes and the Hub tools `hub_list_services`, `hub_list_jobs`,
  `hub_create_job`, `hub_update_job` (backend-operator-mcp). Test: `src/jobs.test.ts` (the
  workspace joins, the person check before the insert, route answers).
