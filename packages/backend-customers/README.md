# @cybercontrol/backend-customers



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-customers` (library)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-drive`, `packages/backend-documents`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Logging:** log profile ids and `maskPhone(phone)` from backend-core (`***2901`). Never log
  customer names, raw phones or document field values.
- **Per-person folders:** every route that adds or deletes a person of a phone (`POST /persons`,
  `PATCH /persons/:id` when it creates one, `DELETE /persons/:id`, `DELETE /households/:phone`,
  `POST /import-shared`) calls `householdChanged` from backend-documents after answering. A deleted
  person's own documents stay in Unsorted (held as an operator decision, never handed to another
  person); files only pinned to them by time are re-pinned. Pins are re-run, so files pinned to
  "the only person" go back to Unsorted when a second person appears.
