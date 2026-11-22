# @cybercontrol/svc-session



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-session` (library)
- **Department:** extension-service
- **Depends on:** `packages/svc-knowledge`, `packages/svc-learning`
- **Used by:** `apps/extension-service`, `packages/svc-fill-planner`
- **Entry points:** `.`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Fill sessions and what happens after a plan runs.

- `fill-session.ts`: in-memory sessions. `attachPlan(..., meta)` stores per-step labels and, through `meta.stepMeta`, server-private mapping provenance (`knowledge_record_id`, `profile_key`, `mapping_status`, ...). Only whitelisted keys are kept; values and selectors never are.
- `execution-evidence.ts`: `persistExecutionEvidence` writes the `sessions` row, journals mapping observations, and feeds learning:
  - Step `succeeded` with `postcondition_met === true` goes to svc-learning `recordSuccessfulExecution` with `userId` and `verified: true`, plus `humanConfirmed: true` when the step's `mapping_disposition` is `confirmed`. Failed steps go to `recordFailedExecution`.
  - Steps whose record id came from a request candidate (`mapping_disposition` `confirmed` or `candidate`) are trusted only if `ownsCandidateRecord` passes: the record is a `field_mapping` in the same workspace with the same profile key. Otherwise the feedback is dropped.
  - When a record is promoted, it is copied into semantic memory (`rememberPromotedMapping`). Memory errors never fail the learning update.
  - Steps whose record id is `semantic:<uuid>` came from semantic memory; their outcome goes to `recordSemanticOutcome` instead.
- `execution-mode.ts`: merges operator preference with the system classification.

Rules:

- Step provenance is server-only. Never return it to the extension.
- Tests: `pnpm test` (`test/step-meta.test.mjs`).
