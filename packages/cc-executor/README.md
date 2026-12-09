# @cc/executor

CyberControl fill executor - sequential kernel + capability modules

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/executor` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./settle-after-act`, `./wait-for-options`, `./fill-one-ng`, `./fill-one-select`, `./fill-one-text`, `./fill-one-date`, `./fill-one-mat`, `./fill-one-radio`, `./ng-option-scorer`, `./ng-session-manager`, `./build-fill-record`, and 15 more
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Sequential fill kernel that runs in the page: fills planned fields in DOM order, settles after each act, verifies, and writes honest records (`docs/extension/KERNEL-FREEZE.md`). It does not plan.

- Roadmap 2.3: before each field the loop (`src/install-sequential.ts`) calls `window.__ccFillPauseCheck()` when the orchestrator installed it, and stops (setting `window.__ccFillPausedAt`) when an OTP/CAPTCHA box has just appeared. Decision: `docs/decisions/fill-human-pause.md`.
- `ag-ui-loop.ts` verifies a radio group by the radio that is checked now (its value or its visible label, matched as a whole label part so "No" never matches "Not applicable"), not by the first radio the group selector resolves to (roadmap 2B.0, live test F4).
