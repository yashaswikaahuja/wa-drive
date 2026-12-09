# @cc/orchestrator

CyberControl fill orchestrator - sequential kernel + ActionPlan paths

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/orchestrator` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./script-manifests`, `./flatten-profile`, `./sequential-kernel-fill`, `./action-plan-fill`, `./mapping-relation`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Fill orchestration for the popup and the service worker: the sequential kernel path (`src/sequential-kernel-fill.ts`) injects the kernel, extracts fields, asks the server for a plan over WSS (HTTPS fallback), runs the fill in the page and saves the session. Planning stays on the server; this package only applies the plan, the client fuzzy residual and the AI residual.

- Records keep the result the page reported. Extra fields are additive only.
- Roadmap 2.2: `fill_request` carries `profileMeta` (only `confidence` and `needsReview` per profile key, never values). After both fill passes, filled records get `needsReview` + `reviewReason` from the server's mapping entries and `reviewKeys`, or from the client source (`server-ai` → `ai_match`, `label-primary` that disagrees with the extractor's `canonicalKey` → `guessed_match`). Contract: `docs/contracts/fill-review-marks.md`.
- Roadmap 2.3 (OTP/CAPTCHA pause): every visible, empty OTP or CAPTCHA text box gets a record `result: 'waiting_human'`, `failReason: 'otp' | 'captcha'`, and the result carries `waitingHuman`. The run stores `ccHumanPause:<tabId>` in `chrome.storage.session` (token, profile id, selectors on the page) and arms a one-shot page watcher that sends `CC_HUMAN_GATE_DONE` once the code is in and new controls appeared. `ctx.continueFrom: { seenSelectors, depth }` plans and fills only controls not seen before (up to 3 continuations). In the service worker, `ctx.requestFillPlan` and `ctx.postFillSession` replace the runtime messages, which would not reach the worker's own listeners. Decision: `docs/decisions/fill-human-pause.md`.
- Mid-fill pause: `executeFill` installs `window.__ccFillPauseCheck` (a new, empty OTP/CAPTCHA text box that was not visible at the start), returns `paused` and `pausedGates`, and the run skips the drift re-plan and arms the watcher with only the filled fields as seen, waiting only on `pausedGates` (a submit CAPTCHA present from the start is reported but does not block the continuation). The watcher also continues when the filled code boxes are hidden again (an OTP overlay closed by Validate). The result carries `pausedMidFill`.
