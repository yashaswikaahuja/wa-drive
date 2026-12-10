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
- `click-control.ts` (`CcClickControl`, roadmap 2B.1): every listed control carries `enabled` (not `disabled` or `aria-disabled="true"`). Real buttons also carry `intent` (`next`, `save_next`, `previous`, `verify`, `send_otp`, `submit`, `preview`, `save`, `search`, `upload`, `reset`, `cancel`, `login`, `captcha`, `other`; English and Hindi words, a hint for the server only) and `heading` (the section title before the button, from `CcScanStandardFields.nearestHeading`; when that finds none, the title of the last form control before the button, as on Form 6's K. Declaration Next). OTP and CAPTCHA controls are now listed with `humanOnly: true`, so the server can see them, but `press()` refuses them with `human_only` and `elementFor()` returns `null`, so `mouse_click` and `hover` cannot reach them by selector either.
- `label-still-matches.ts` (live test F4, e-Shram): a radio or checkbox group's selector (`[name="epfo"]`) resolves to its first option, whose own label is "Yes", while the plan carries the question. The guard now also accepts the question when the smallest block holding the whole group, and no other group, shows that text. Before this, `fill_form` skipped every such radio group as `label_drift` without clicking. A question from another group (ESIC planned onto EPFO) is still refused.
