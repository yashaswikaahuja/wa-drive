# @cc/background

CyberControl service worker modules - all background.ts logic

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/background` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Service-worker modules behind `background.ts`. `wss-manager` answers popup/kernel messages over the WSS session: `WSS_FILL_REQUEST` builds the `fill_request` payload field by field, so a new field must be added there to reach the server. It forwards `profileMeta` (roadmap 2.2, `docs/contracts/fill-review-marks.md`) and `buttons` (roadmap 2B.1, `docs/contracts/fill-request-page-structure.md`).


`CC_HUMAN_GATE_DONE` (from the page watcher armed by a fill, roadmap 2.3) is answered at once and handed to `CcWssSession.continueAfterHumanGate`, which checks the sender and token. Decision: `docs/decisions/fill-human-pause.md`.
