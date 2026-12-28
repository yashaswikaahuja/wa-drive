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
- **A job's person is the workspace's** (Dec 2026). Before, `POST /jobs` took any profile id and
  dispatch joined that profile with no workspace check, so it returned another cafe's saved values.
  - `createJob` writes the row with `INSERT ... SELECT FROM profiles WHERE id AND workspace_id`, so
    the check and the insert are one statement. Refusals: 404 `Person not found`, 400
    `Unknown service` (was a 500), 400 `Notes are too long` (`CREATE_JOB_HTTP`).
  - `listHubJobs` (`GET /jobs`) and `loadJobForDispatch` join the person with
    `p.workspace_id = j.workspace_id`, so an old bad row is hidden from the list and is a 404 on dispatch.
  - `updateJobStatus` (`PATCH /jobs/:id`) accepts a `sessionId` only if it is a session of the
    workspace (400 `Session not found`; a non-UUID used to be a 500). It returns the previous status.
  - Database: migration `032_jobs_person_in_workspace.sql` adds the foreign key
    `jobs (workspace_id, profile_id) -> profiles (workspace_id, id)` as `NOT VALID` (new rows only).
    Old rows: `aws-mvp-debug-logs.yml` prints their count; validate the key once it is 0.
  - Tests: `src/jobs.integration.test.ts` against Postgres (`JOBS_TEST_DATABASE_URL`, run by the
    "Documents DB tests" workflow): another cafe's person, dispatch of an old bad row, scoping.
- **For the Hub tools** (`hub_list_services`, `hub_list_jobs`, `hub_create_job`, `hub_update_job` in
  backend-operator-mcp, wired by apps/backend): `listServices`, `listJobs` (ids, statuses and
  services only; the person joined within the job's workspace, so old bad rows are left out), and
  `updateJobStatus` with `byAi`:
  - Only `AI_TRANSITIONS`, under the job's row lock: an AI never sets `in_progress` (dispatch does,
    with the run's session, so a hand-set start can't block dispatch) or `queued` (no second
    dispatch); it completes only a service without `requires_review` (`review_required`) and not
    from `needs_review`; completed and cancelled stay (`transition_not_allowed` with `from`).
  - Its notes are appended to the job's (last `MAX_KEPT_NOTES` characters kept), and the Hub
    audit entry has `viaAi: true`.
  - The Hub route (a person) keeps choosing any status; `started_at` is now set on the first start
    only. DB tests in `src/jobs.integration.test.ts`.
