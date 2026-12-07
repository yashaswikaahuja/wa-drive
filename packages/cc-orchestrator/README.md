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
