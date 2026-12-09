# @cybercontrol/svc-mapping-core

extension-service's own copy of the DOB split, mapping relation and option-persist rules (types and field identity included). Independent of the extension's @cc/mapper-core: changes here do not reach the extension.

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-mapping-core` (library)
- **Department:** extension-service
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension-service`
- **Entry points:** `./types`, `./field-ident`, `./split-dob`, `./mapping-relation`, `./persist-options`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

The extension-service's own copy of the DOB split, mapping relation and option-persist rules, plus the types and field identity helpers they need. The WSS fill planner uses it to split dates and apply saved mapping relations, and `/mappings` uses it to decide which field options to persist.

Rules:
- Department: extension-service. This is an independent copy of the extension's `@cc/mapper-core`. Do not import from the extension's packages and do not expect changes to arrive from them. Keep the two behaviors aligned only through an agreed change request between the departments.
- Pure functions only: no network, no database, no filesystem. Callers pass data in.
- `notDobBox(field)` (`field-ident.ts`): true for a box that mentions date of birth but cannot hold one (proof-of-DOB radio or dropdown, "documents for proof" text, checkbox, `mm-yyyy` box). `isFullDateWidget`, `refusesDobSplit`, `fieldAtomHint` and `profileKeyAgreesWithField` use it, so the WSS planner never plans the DOB there, even with a stale `dob` canonical key (roadmap 2B.0, live test F22). Tests: `tests/split-dob.test.ts`.
- Entry points are the public API (`./types`, `./field-ident`, `./split-dob`, `./mapping-relation`, `./persist-options`). The Docker build vendors the compiled `dist/` (Node 20 ESM), so run `pnpm --filter @cybercontrol/svc-mapping-core build` before running the service tests or building the image.
- Behavior changes need a test in `tests/`. Update this README and `docs/` in the same change.
