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

- `click-control.ts` (#466 F63): a `<label for>` is listed as a control only when it points at a checkbox or radio (custom checkboxes are pressed through their label); labels of text boxes and selects are not listed as buttons any more.
- `action-guard.ts` (`CcActionGuard`, #466 S19): the one action boundary. `fillBlock(el, label)` refuses CAPTCHA (including "Security Code"), OTP (but not a mobile box whose label only mentions the OTP), password (also `type="text"` boxes labelled Password), file and declaration/consent checkboxes; `pressBlock(el, label)` refuses declaration ticks (also through their `<label>`) and final submit / payment buttons ("Final Submit", "Submit Application", "Pay Now", "Make Payment"). It reads the live element's id, name, type, labels, placeholder and aria-label, so a caller cannot bypass it by describing the field differently. Called by `install-sequential.ts` (popup Fill and MCP `fill_form`, record `skipped` with `failReason: human_gate:<gate>`), `ag-ui-loop.ts` (no retry on a refused field), `click-control.ts` `press()`/`elementFor()` (`human_only` with `gate`) and `pointer-keys.ts` (`mouse_click` returns `human_only`; `keyboard` text, Space or Enter on a refused control returns `blocked_field`). `install-fill-one.ts` no longer logs the value. Tests: `tests/action-guard.test.ts`.
- Roadmap 2.3: before each field the loop (`src/install-sequential.ts`) calls `window.__ccFillPauseCheck()` when the orchestrator installed it, and stops (setting `window.__ccFillPausedAt`) when an OTP/CAPTCHA box has just appeared. Decision: `docs/decisions/fill-human-pause.md`.
- `ag-ui-loop.ts` verifies a radio group by the radio that is checked now (its value or its visible label, matched as a whole label part so "No" never matches "Not applicable"), not by the first radio the group selector resolves to (roadmap 2B.0, live test F4).
- `ag-ui-loop.ts` `run()` catches an exception from one box and records it as `failed` with `failReason: error: <message>`, so the other boxes and their records are kept (#466 S38).
- `ag-ui-loop.ts` `needsList()` (the IRCTC station-list path: type, open the list, pick an option) applies only to typed boxes. A `<select>`, `<textarea>` or a choice/date/file box is never a list, and a "Police Station" / "थाना" label is not a station. Before this, the Bihar RTPS Police Station dropdown got the text-box typing path and failed with `Illegal invocation` (#466 S38).
- `click-control.ts` (`CcClickControl`, roadmap 2B.1): every listed control carries `enabled` (not `disabled` or `aria-disabled="true"`). Real buttons also carry `intent` (`next`, `save_next`, `previous`, `verify`, `send_otp`, `submit`, `preview`, `save`, `search`, `upload`, `reset`, `cancel`, `login`, `captcha`, `other`; English and Hindi words, a hint for the server only) and `heading` (the section title before the button, from `CcScanStandardFields.nearestHeading`; when that finds none, the title of the last form control before the button, as on Form 6's K. Declaration Next). OTP and CAPTCHA controls are now listed with `humanOnly: true`, so the server can see them, but `press()` refuses them with `human_only` and `elementFor()` returns `null`, so `mouse_click` and `hover` cannot reach them by selector either.
- `label-still-matches.ts` (live test F4, e-Shram): a radio or checkbox group's selector (`[name="epfo"]`) resolves to its first option, whose own label is "Yes", while the plan carries the question. The guard now also accepts the question when the smallest block holding the whole group, and no other group, shows that text. Before this, `fill_form` skipped every such radio group as `label_drift` without clicking. A question from another group (ESIC planned onto EPFO) is still refused.
