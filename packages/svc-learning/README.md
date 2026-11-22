# @cybercontrol/svc-learning



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-learning` (library)
- **Department:** extension-service
- **Depends on:** `packages/svc-knowledge`
- **Used by:** `apps/extension-service`, `packages/svc-runtime`, `packages/svc-session`
- **Entry points:** `.`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Turns fill outcomes and operator corrections into knowledge record changes.

- `learning-engine.ts`: `recordSuccessfulExecution`, `recordFailedExecution`, `processCorrections`. On success, it saves promotion evidence in `payload.execution_stats`: success and total counts, distinct `operators` (up to 20), and `verified_executions` (when the caller passes `verified: true`).
- `confidence-manager.ts`: `getPromotionDecision` is a multi-dimensional check, not one threshold. Before deciding, it rebuilds evidence from the record (operators, verified fills, success ratio, `correction_history`), because its in-memory state is lost on restart. Persisted evidence can add blockers but never clear one seen in memory.

Promotion of a draft to `active` needs at least 3 successful fills and a success ratio of 0.7 or more. AI-generated drafts (`ai_generated` tag) also need a verified fill, zero corrections, and at least 2 distinct operators.

**Operator confirmation fast path:** when the operator confirmed the mapping (`humanConfirmed: true`) and that fill was verified, the minimum-fills and 2-operator rules are waived for draft to `active`. Corrections, critical-field errors and a low success ratio still block. Promotion from `active` to `validated` always needs the full evidence.

Rules:

- Plan steps keep the record id they were planned with, but every update writes a new version. `recordSuccessfulExecution` and `recordFailedExecution` follow the lineage to the current version, and a promotion returns the new version as `outcome.record`.
- `verified: true` only when the post-fill check confirmed the value (`postcondition_met === true`).
- Any critical-field correction blocks promotion permanently.
- Tests: `pnpm test`. The integration test (AI draft, verified fills by 2 operators, then promotion and copy into semantic memory) needs `SEMANTIC_TEST_DATABASE_URL`.
