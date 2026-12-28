# @cybercontrol/backend-dashboard



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-dashboard` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Job counts** (`GET /stats`) count only jobs whose person is in the same workspace. Jobs made
  before Dec 2026 could name another cafe's person (fixed in backend-jobs); those rows are left
  out instead of counted.
