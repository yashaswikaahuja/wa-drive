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

- #466 S7 S8: the HTTPS-fallback plan reuses only saved rows with `source` `manual` or `confirmed`. Rows the Stage 3b sync wrote after earlier fills (`agent`) are proposals; the server no longer sends `preferMapsOnly: true`, so the AI residual runs for every field that has no confirmed row.
- **Popup Fill runs the server pipeline** (#466 D5, 5.93.23). `CcSequentialKernelFill.run` first calls `POST {backendUrl}/browser-task/pipeline/run { profileId, tabId }`.
  - The server reads the whole form, has the AI plan every box with the full form as context, fills and checks each box through this extension, and returns what it filled and what the operator must answer.
  - Each pipeline row becomes a record. Asked boxes become `skipped` with `needsReview` and `failReason: needs_operator`. `matchBy` is `pipeline-ai`, `pipeline-saved` or `pipeline-rules`. Values are the server's masked values.
  - The session is saved as before. The status line reads "Filled N, M need you (AI read K boxes)".
  - The in-page fill below stays as the fallback in these cases:
    - the route is missing (404) or fails fast (500, 503);
    - the extension socket is down;
    - `chrome.storage.local.ccFillEngine` is `legacy`;
    - the run is in the service worker (MCP `fill`, OTP continuation), whose browser task would block the pipeline's own tasks.
  - No second fill (#466 S39): on 502 or 504 (the proxy gave up waiting) or when the answer is lost, the server may still be filling the tab, so the in-page fill is not started. The result is `ok: false`, `error: pipeline_no_answer`, with the message to wait, check the form and press Fill again.
  - Tests: `tests/popup-pipeline.test.ts`.
- Records keep the result the page reported. Extra fields are additive only.
- Roadmap 2.2: `fill_request` carries `profileMeta` (only `confidence` and `needsReview` per profile key, never values). After both fill passes, filled records get `needsReview` + `reviewReason` from the server's mapping entries and `reviewKeys`, or from the client source (`server-ai` → `ai_match`, `label-primary` that disagrees with the extractor's `canonicalKey` → `guessed_match`). Contract: `docs/contracts/fill-review-marks.md`.
- Roadmap 2.3 (OTP/CAPTCHA pause): every visible, empty OTP or CAPTCHA text box gets a record `result: 'waiting_human'`, `failReason: 'otp' | 'captcha'`, and the result carries `waitingHuman`. The run stores `ccHumanPause:<tabId>` in `chrome.storage.session` (token, profile id, selectors on the page) and arms a one-shot page watcher that sends `CC_HUMAN_GATE_DONE` once the code is in and new controls appeared. `ctx.continueFrom: { seenSelectors, depth }` plans and fills only controls not seen before (up to 3 continuations). In the service worker, `ctx.requestFillPlan` and `ctx.postFillSession` replace the runtime messages, which would not reach the worker's own listeners. Decision: `docs/decisions/fill-human-pause.md`.
- Mid-fill pause: `executeFill` installs `window.__ccFillPauseCheck` (a new, empty OTP/CAPTCHA text box that was not visible at the start), returns `paused` and `pausedGates`, and the run skips the drift re-plan and arms the watcher with only the filled fields as seen, waiting only on `pausedGates` (a submit CAPTCHA present from the start is reported but does not block the continuation). The watcher also continues when the filled code boxes are hidden again (an OTP overlay closed by Validate). The result carries `pausedMidFill`.
- Shared selectors (roadmap 2B.0, live test F20): a `skip` field (disabled, hidden) deletes the plan for its selector only when no fillable field has the same selector. ECI Form 6's two `#districtCd` selects and its two `[name="date"]` boxes no longer wipe the fillable one. OTP, CAPTCHA, upload and submit controls always delete. Unique field identity comes with Phase 2B.1.
- DOB veto (live test F22): neither a server mapping nor the client fuzzy residual may put the DOB into a box that mentions date of birth but cannot hold one (proof-of-DOB radio or dropdown, "documents for proof" text, a `mm-yyyy` box).
- Perception v2 (roadmap 2B.1): `fill_request` fields also carry `disabled`, `heading` and `domIndex` from the extractor (structure only, no values) so the server can plan by section and skip locked controls.
- Buttons (roadmap 2B.1b): `fill_request` also carries `buttons`: `{ selector, label, intent, enabled, humanOnly, heading }` for each real button `CcClickControl.list` sees (at most 60). Structure only; the fill presses nothing. Contract: `docs/contracts/fill-request-page-structure.md`.
- Part boxes and length guard (live test F19): in `executeFill`, boxes planned the same digits whose `rules.maxLength` add up to its length (e-Shram Aadhaar 4 + 4 + 4) each get their own part in `domIndex` order (`matchBy: split-parts`). A digit value longer than its box's `maxLength` is not written and gets a `skipped` / `too_long` record: the value setter ignores maxlength, so the box held all 12 digits and was reported `filled`.
