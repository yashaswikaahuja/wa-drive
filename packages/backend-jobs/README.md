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
