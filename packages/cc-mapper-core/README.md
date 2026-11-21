# @cc/mapper-core

CyberControl mapper core: types, field identity, DOB split and mapping relations shared by the extension and the extension-service

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/mapper-core` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `packages/cc-mapper`
- **Entry points:** `./types`, `./field-ident`, `./split-dob`, `./mapping-relation`, `./persist-options`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Owns the pure, browser-safe rules the extension's field mapper builds on: the shared `types`, field identity (`field-ident`), date-of-birth splitting (`split-dob`), profile/field relations (`mapping-relation`) and the ajax-options persistence rule (`persist-options`).

Rules:
- Department: extension. This is the extension's copy. The extension-service has its own independent copy, `@cybercontrol/svc-mapping-core`. Never import one from the other; a behavior change here does not reach the service automatically, so raise it with the extension-service owners.
- Pure functions only: no DOM, no network, no storage, no `chrome.*`, no Node-only APIs. It must run in the page, the service worker and Node.
- No imports from other workspace packages. `@cc/mapper` depends on this package, never the reverse (the `window` typings live in `@cc/mapper`, not here).
- Entry points are the public API (`./types`, `./field-ident`, `./split-dob`, `./mapping-relation`, `./persist-options`). Do not deep-import `src/` files.
- Behavior changes need a test in `tests/`. Update this README and `docs/` in the same change.
