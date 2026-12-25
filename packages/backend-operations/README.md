# @cybercontrol/backend-operations



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-operations` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-communications`
- **Used by:** `apps/backend`, `packages/backend-auth`, `packages/backend-owner`, `packages/backend-whatsapp`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._
- **Health monitor:** `driveLinked` counts a workspace as linked only when it has a Drive refresh
  token and no `drive_revoked_at` mark (Google refused the sign-in; see backend-drive).
